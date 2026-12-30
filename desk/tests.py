"""Regression checks for user boundaries and asynchronous model work."""

import json
from tempfile import TemporaryDirectory
from unittest.mock import patch
from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from .models import (
    Binding,
    Feed,
    Folder,
    Job,
    Match,
    Paper,
    Provider,
    TranslationPreference,
)
from .network import cipher
from .tasks import accept, process_one, store_pdf


class DeskTests(TestCase):
    @patch("desk.views.chat", return_value=("OK", 2))
    def test_draft_does_not_save(self, chat):
        args = dict(url="https://example.org/v1", model="model-id", key="secret")
        self.assertEqual(self.post("test-draft", **args).status_code, 200)
        self.assertFalse(Provider.objects.exists())
        self.post("model", name="Private", **args)
        p = Provider.objects.get()
        self.assertEqual(
            self.post(
                "test-draft",
                id=p.pk,
                url="https://example.net/v1",
                model="other",
                key="",
            ).status_code,
            400,
        )
        self.assertEqual(chat.call_count, 1)

    def test_expiry_and_shared_inbox(self):
        from django.utils import timezone
        from datetime import timedelta
        from .tasks import expire_candidates

        self.feed.criteria = ""
        self.feed.filters = {"retention": 7}
        self.feed.save()
        other = Feed.objects.create(owner=self.a, name="other", query="brain")
        accept(self.feed, self.data)
        accept(other, self.data)
        for field, value in [
            ("notes", "my note"),
            ("star", True),
            ("score", 5),
            ("inbox", False),
            ("opened", timezone.now()),
            ("file", "saved.pdf"),
        ]:
            accept(self.feed, {"title": field})
            Paper.objects.filter(title=field).update(**{field: value})
        accept(self.feed, {"title": "expired"})
        expire_candidates(timezone.now() + timedelta(days=8))
        self.assertEqual(Paper.objects.count(), 7)
        self.assertTrue(Paper.objects.filter(title="score", score=5).exists())
        self.assertEqual(accept(self.feed, {"title": "expired"}), 0)
        self.assertTrue(Match.objects.filter(feed=other).exists())
        self.assertFalse(Paper.objects.filter(title="expired").exists())

    def test_inbox_groups_keep_distinct_matches_with_the_same_name(self):
        other = Feed.objects.create(owner=self.a, name=self.feed.name, query="other")
        accept(self.feed, self.data)
        accept(other, self.data)
        Match.objects.filter(feed=other).update(rating="低相关")
        papers = self.post("state").json()["papers"]
        self.assertEqual(len(papers), 1)
        self.assertEqual(
            {m["feed_id"]: m["rating"] for m in papers[0]["matches"]},
            {self.feed.id: "待确认", other.id: "低相关"},
        )
        self.feed.delete()
        other.delete()
        self.assertEqual(self.post("state").json()["papers"][0]["matches"], [])

    def test_personal_scores(self):
        paper = Paper.objects.create(
            owner=self.a, uid="one", title="Study", status="已读", star=True
        )
        other = Paper.objects.create(owner=self.b, uid="one", title="Study")
        folder = Folder.objects.create(owner=self.a, name="重点论文")
        paper.folders.add(folder)
        self.assertEqual(self.post("state").json()["papers"][0]["score"], 0)
        for score in [1, 4, 5]:
            self.assertEqual(
                self.post(
                    "bulk", op="score", value=score, ids=[paper.pk, other.pk]
                ).status_code,
                200,
            )
            row = self.post("state").json()["papers"][0]
            self.assertEqual(
                (row["score"], row["status"], row["star"], row["folders"]),
                (score, "已读", True, [folder.pk]),
            )
        other.refresh_from_db()
        self.assertEqual(other.score, 0)
        for invalid in [-1, 6, True, "5", None, 2.5]:
            self.assertEqual(
                self.post(
                    "bulk", op="score", value=invalid, ids=[paper.pk]
                ).status_code,
                400,
            )
        self.post("bulk", op="status", value="待读", ids=[paper.pk])
        self.post("bulk", op="star", value=False, ids=[paper.pk])
        self.post("bulk", op="remove", value=folder.pk, ids=[paper.pk])
        paper.refresh_from_db()
        self.assertEqual(paper.score, 5)
        self.post("bulk", op="score", value=0, ids=[paper.pk])
        paper.refresh_from_db()
        self.assertEqual(paper.score, 0)

    @patch.dict(
        "desk.sources.SOURCES",
        {
            "OpenAlex": lambda *args, **kwargs: [
                {"title": "preprint", "published": False},
                {"title": "other", "published": True, "ranks": []},
                {"title": "A", "published": True, "ranks": ["ccf"]},
                {"title": "Q1", "published": True, "ranks": ["jcr"]},
            ]
        },
    )
    def test_advanced_immediate_sync(self):
        from .sources import search
        from django.conf import settings

        opts = {"published": True, "ranks": ["ccf", "jcr"]}
        self.assertEqual(
            [p["title"] for p in search("OpenAlex", "AI", opts)], ["A", "Q1"]
        )
        self.assertEqual(search("arXiv", "AI", opts), [])
        response = self.post(
            "feed",
            name="trial",
            query="brain",
            sources=["OpenAlex"],
            criteria="",
            hour=22,
            sync_now=True,
            published=True,
        )
        self.assertEqual(response.status_code, 200)
        feed = Feed.objects.get(name="trial")
        self.post("sync", id=feed.pk)
        self.assertEqual(Job.objects.filter(feed=feed).count(), 1)
        process_one()
        self.assertEqual(Paper.objects.count(), 3)

    @patch.dict(
        "desk.sources.SOURCES",
        {
            "arXiv": lambda *args, **kwargs: [{"title": "preprint", "source": "arXiv"}],
            "OpenAlex": lambda *args, **kwargs: [
                {"title": "top conference", "published": True, "ranks": ["ccf"]},
                {"title": "unranked", "published": True, "ranks": []},
                {"title": "not published", "published": False, "ranks": ["jcr"]},
            ],
            "PubMed": lambda *args, **kwargs: [
                {"title": "Q1 study", "published": True, "ranks": ["jcr"]},
                {"title": "unranked journal", "published": True, "ranks": []},
            ],
        },
    )
    def test_mixed_feed_keeps_preprints_and_filters_publications(self):
        from pathlib import Path

        with TemporaryDirectory() as data, override_settings(DATA=Path(data)):
            for path in ("CCF2026.csv", "JCR2025.csv"):
                (Path(data) / path).touch()
            args = dict(
                name="mixed",
                query='("any-to-any" OR "missing modality") AND MRI',
                hour=9,
                criteria="",
                sources=["arXiv", "OpenAlex", "PubMed"],
                ranks=["ccf", "jcr"],
                title_abstract=True,
                sync_now=True,
            )
            self.assertEqual(self.post("feed", **args).status_code, 200)
            feed = Feed.objects.get(name="mixed")
            self.assertCountEqual(feed.sources, args["sources"])
            self.assertTrue(feed.filters["title_abstract"])
            self.assertTrue(feed.filters["published"])
            process_one()
            self.assertCountEqual(
                feed.match_set.values_list("paper__title", flat=True),
                ["preprint", "top conference", "Q1 study"],
            )
            args.update(id=feed.id, sources=["arXiv"])
            self.assertEqual(self.post("feed", **args).status_code, 400)

    @patch("desk.tasks.search", return_value=[{"title": "MRI", "abstract": "test"}])
    def test_metadata_import_does_not_start_models(self, search):
        from .tasks import sync_feed

        provider = Provider.objects.create(owner=self.a, name="test")
        for task in ("title", "screen"):
            Binding.objects.create(owner=self.a, provider=provider, task=task)
        TranslationPreference.objects.create(owner=self.a, mode="all")
        self.feed.sources = ["arXiv"]
        sync_feed(self.feed, queue_models=False)
        self.assertEqual(self.feed.match_set.count(), 1)
        self.assertFalse(Job.objects.exists())
        sync_feed(self.feed)
        self.assertEqual(Job.objects.get().kind, "screen")

    @patch("desk.sources.get")
    def test_boolean_query_per_source(self, get):
        from .sources import search, query_expression

        q = '("any-to-any" OR "missing MRI") synthesis'
        opts = dict(title_abstract=True, days=30)
        get.return_value.content = b"<feed/>"
        search("arXiv", q, opts)
        expr = get.call_args.kwargs["search_query"]
        self.assertIn(
            '(ti:"any-to-any" OR abs:"any-to-any") OR (ti:"missing MRI" OR abs:"missing MRI")',
            expr,
        )
        self.assertIn("AND (ti:synthesis OR abs:synthesis)) AND submittedDate:", expr)
        self.assertEqual(
            query_expression("brain MRI", "arXiv"), "all:brain AND all:MRI"
        )
        get.return_value.json.return_value = {
            "results": [],
            "esearchresult": {"idlist": []},
        }
        search("PubMed", q, opts)
        self.assertEqual(
            get.call_args.kwargs["term"],
            '("any-to-any"[tiab] OR "missing MRI"[tiab]) AND synthesis[tiab]',
        )
        search("OpenAlex", q, opts)
        self.assertIn(
            'title_and_abstract.search:("any-to-any" OR "missing MRI") AND synthesis',
            get.call_args.kwargs["filter"],
        )
        for bad in [
            "brain OR",
            "(MRI",
            '""',
            '"MRI',
            "MRI AND OR brain",
            "brain,filter:other",
        ]:
            with self.assertRaises(ValueError):
                query_expression(bad, "arXiv", True)

    def setUp(self):
        self.a = User.objects.create_user("alice")
        self.b = User.objects.create_user("bob")
        self.client.force_login(self.a)
        self.data = dict(title="A study", abstract="Paper abstract", doi="10.1234/test")
        self.feed = Feed.objects.create(
            owner=self.a, name="MRI", query="brain", criteria="脑影像"
        )

    def post(self, action, **data):
        return self.client.post("/api/" + action, data, content_type="application/json")

    def test_private_files_folders_and_providers(self):
        paper = Paper.objects.create(owner=self.b, uid="one", title="B")
        folder = Folder.objects.create(owner=self.b, name="private")
        provider = Provider.objects.create(owner=self.b, name="B")
        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path):
            store_pdf(paper, b"%PDF-1.4\n%%EOF")
            self.assertEqual(self.client.get("/pdf/" + str(paper.pk)).status_code, 404)
            self.assertEqual(
                self.post("bulk", ids=[paper.pk], op="delete").status_code, 400
            )
            self.assertEqual(self.post("folder-delete", id=folder.pk).status_code, 400)
            self.assertEqual(self.post("model-delete", id=provider.pk).status_code, 400)
            self.assertEqual(self.post("state").json()["papers"], [])
            self.client.force_login(self.b)
            self.assertEqual(self.client.get("/pdf/" + str(paper.pk)).status_code, 200)

    @patch("desk.network.request")
    def test_model_workflow(self, request):
        TranslationPreference.objects.create(owner=self.a, mode="filtered")
        self.post(
            "model",
            name="Example",
            url="https://example.org/v1",
            model="test",
            key="private-token",
        )
        model = Provider.objects.get()
        self.assertNotIn("private-token", model.key)
        self.assertEqual(cipher.decrypt(model.key.encode()).decode(), "private-token")
        self.assertNotIn("key", self.post("state").json()["models"][0])
        self.post(
            "bindings",
            **{
                k: dict(provider=model.pk, prompt="")
                for k in ["screen", "title", "summary", "translation"]
            },
        )

        def reply(url, body, key):
            self.assertEqual(url, "https://example.org/v1/chat/completions")
            self.assertEqual(key, "private-token")
            message = body["messages"][0]["content"]
            result = "译" * 120
            if "rating" in message:
                result = json.dumps({"rating": "高度相关", "reason": "研究方向一致"})
            return json.dumps(
                {
                    "choices": [{"message": {"content": result}}],
                    "usage": {"total_tokens": 12},
                }
            ).encode()

        request.side_effect = reply
        self.assertEqual(accept(self.feed, self.data), 1)
        self.assertEqual(accept(self.feed, self.data), 0)
        for _ in range(4):
            self.assertTrue(process_one())
        self.assertFalse(process_one())
        p = Paper.objects.get()
        self.assertTrue(p.translation and p.zh)
        self.assertEqual(len(p.summary), 100)
        self.assertEqual(Match.objects.get().rating, "高度相关")
        self.assertEqual(Job.objects.filter(state="done", tokens=12).count(), 4)

    @patch("desk.tasks.search")
    def test_save_without_model_then_bind(self, search):
        search.return_value = [self.data]
        args = dict(
            name="New",
            query="vision",
            hour=8,
            criteria="统一模型",
            sources=["OpenAlex"],
            sync_now=True,
        )
        self.assertEqual(self.post("feed", **args).status_code, 200)
        f = Feed.objects.get(name="New")
        self.assertEqual(f.criteria, "统一模型")
        process_one()
        self.assertEqual(f.match_set.get().rating, "待确认")
        self.assertFalse(Job.objects.filter(kind="screen").exists())
        other = Provider.objects.create(owner=self.b, name="Other")
        self.assertEqual(
            self.post("feed", id=f.id, screen_provider=other.pk, **args).status_code,
            400,
        )
        self.assertFalse(Binding.objects.exists())
        model = Provider.objects.create(owner=self.a, name="Mine")
        self.assertEqual(
            self.post("feed", id=f.id, screen_provider=model.pk, **args).status_code,
            200,
        )
        self.assertEqual(Binding.objects.get(task="screen").provider, model)
        process_one()
        self.assertEqual(Job.objects.filter(kind="screen", state="queued").count(), 1)

    @patch("desk.tasks.chat", side_effect=ValueError("上游暂时不可用"))
    def test_failure_retry_and_filing(self, chat):
        provider = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="screen", provider=provider)
        accept(self.feed, self.data)
        process_one()
        failed = Job.objects.get(state="failed")
        self.post("retry", id=failed.pk)
        self.assertEqual(Job.objects.filter(state="queued").count(), 1)
        paper = Paper.objects.get()
        for name in ["论文", "组会"]:
            folder = Folder.objects.create(owner=self.a, name=name)
            self.post("bulk", op="add", ids=[paper.pk], value=folder.pk)
        paper.refresh_from_db()
        self.assertFalse(paper.inbox)
        self.assertEqual(paper.folders.count(), 2)
        self.assertTrue(self.post("paper", **self.data).json()["duplicate"])
        self.assertEqual(Paper.objects.count(), 1)

    @patch("desk.tasks.chat", return_value=("测试译文", 1))
    def test_translate_all(self, chat):
        one = Paper.objects.create(
            owner=self.a, uid="one", title="Study", abstract="Summary", zh="已有标题"
        )
        two = Paper.objects.create(owner=self.a, uid="two", title="No abstract")
        other = Paper.objects.create(owner=self.b, uid="other", title="Private")
        args = dict(op="translate_all", ids=[one.pk, two.pk, other.pk])
        provider = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="screen", provider=provider)
        self.assertEqual(self.post("bulk", **args).status_code, 400)
        for task in ("title", "translation", "summary"):
            Binding.objects.create(owner=self.a, task=task, provider=provider)
        self.assertEqual(
            self.post("bulk", **args).json(),
            dict(queued=3, active=0, missing_abstract=2, filled=1),
        )
        self.assertEqual(self.post("bulk", **args).json()["active"], 3)
        self.assertEqual(Job.objects.count(), 3)
        self.assertFalse(Job.objects.filter(paper=other).exists())
        Paper.objects.filter(pk=one.pk).update(summary="手动补充")
        for _ in range(3):
            self.assertTrue(process_one())
        self.assertEqual(chat.call_count, 2)
        one.refresh_from_db()
        two.refresh_from_db()
        self.assertEqual(
            (one.zh, one.summary, one.translation, two.zh),
            ("已有标题", "手动补充", "测试译文", "测试译文"),
        )
        self.assertEqual(self.post("bulk", **args).json()["queued"], 0)
        self.assertFalse(process_one())
        self.post("bulk", op="title", ids=[one.pk])
        self.assertTrue(process_one())
        one.refresh_from_db()
        self.assertEqual(one.zh, "测试译文")

    def test_partial_translation_bindings(self):
        paper = Paper.objects.create(
            owner=self.a, uid="one", title="Study", abstract="Summary"
        )
        provider = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="summary", provider=provider)
        self.assertEqual(
            self.post("bulk", op="translate_all", ids=[paper.pk]).json()["queued"], 1
        )
        self.assertEqual(Job.objects.get().kind, "summary")

    def test_venue_metrics(self):
        from .ranking import catalog, publication_info
        from pathlib import Path

        catalog.cache_clear()
        self.addCleanup(catalog.cache_clear)
        with TemporaryDirectory() as path, override_settings(DATA=Path(path)):
            (Path(path) / "CCF2026.csv").write_text(
                "Journal,CCF推荐类型,CCF推荐类别（国际学术刊物/会议）\n"
                "Journal A,A类,刊物\nJournal B,B类,刊物\nJournal C,C类,刊物\nVision Forum,B类,会议\n"
            )
            (Path(path) / "JCR2025.csv").write_text(
                "Journal,ISSN,EISSN,Web of Science,IF(2025),IF Quartile(2025)_1\n"
                "Journal A,1234-567X,,SCIE,12.3,Q1\nJournal B,4321-5678,,SSCI,2.3,Q2\n"
                "Journal C,,,SCIE,N/A,Q3\nJournal D,,,SCIE,<0.1,Q4\n"
            )
            self.assertEqual(
                publication_info("Journal B", {}),
                ([], dict(impact_factor="2.3", year=2025, ccf="B")),
            )
            self.assertEqual(publication_info("Journal C", {}), ([], dict(ccf="C")))
            self.assertEqual(
                publication_info("Journal D", {})[1]["impact_factor"], "<0.1"
            )
            self.assertEqual(
                publication_info(
                    "Proceedings of the Vision Forum", {"kind": "conference"}
                ),
                ([], dict(ccf="B")),
            )
            self.assertEqual(publication_info("Vision Forum Workshops", {}), ([], {}))
            self.assertEqual(
                publication_info("Journal A", {"kind": "conference"}), ([], {})
            )
            p = Paper.objects.create(
                owner=self.a,
                uid="old",
                title="Archived",
                source="Journal A",
                published=True,
            )
            self.assertEqual(
                self.post("state").json()["papers"][0]["metrics"],
                dict(impact_factor="12.3", year=2025, ccf="A"),
            )
            self.post(
                "paper",
                title="Abbreviated",
                source="J. A.",
                venue=dict(kind="journal", issns=["1234-567x"]),
                published=True,
            )
            item = self.post("state").json()["papers"][0]
            self.assertEqual(item["ranks"], ["ccf", "jcr"])
            self.assertEqual(item["metrics"]["impact_factor"], "12.3")
            self.post("paper", id=item["id"], title=item["title"], source="Journal B")
            self.assertEqual(self.post("state").json()["papers"][0]["metrics"], {})
            self.assertEqual(Paper.objects.get(pk=item["id"]).venue, {})
            self.post("paper", title="Preprint", source="Journal A")
            self.assertEqual(self.post("state").json()["papers"][0]["metrics"], {})

    @patch("desk.tasks.chat", return_value=('{"rating":"低相关","reason":"不相关"}', 1))
    def test_subscription_translation_modes(self, chat):
        provider = Provider.objects.create(owner=self.a, name="Mock")
        mapping = {
            task: dict(provider=provider.pk, prompt="")
            for task in ["title", "translation", "summary", "screen"]
        }
        self.assertEqual(self.post("state").json()["auto_translate"], "off")
        self.assertEqual(
            self.post("bindings", auto_translate="invalid", **mapping).status_code, 400
        )
        self.assertFalse(Binding.objects.exists())
        self.post("bindings", auto_translate="off", **mapping)
        accept(self.feed, dict(title="manual", abstract="test"))
        self.assertEqual(Job.objects.get().kind, "screen")
        process_one()
        self.assertFalse(process_one())
        self.post("bindings", auto_translate="filtered", **mapping)
        accept(self.feed, dict(title="filtered", abstract="test"))
        process_one()
        self.assertFalse(process_one())
        self.assertEqual(chat.call_count, 2)
        self.post("bindings", auto_translate="all", **mapping)
        self.assertEqual(self.post("state").json()["auto_translate"], "all")
        self.assertEqual(accept(self.feed, self.data), 1)
        self.assertEqual(accept(self.feed, self.data), 0)
        self.assertCountEqual(
            Job.objects.filter(state="queued").values_list("kind", flat=True),
            mapping.keys(),
        )
        self.client.force_login(self.b)
        self.assertEqual(self.post("state").json()["auto_translate"], "off")
        self.assertFalse(self.post("state").json()["jobs"])

    def test_unscreened_feed_translation(self):
        provider = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="title", provider=provider)
        self.feed.criteria = ""
        accept(self.feed, dict(title="off"))
        self.assertEqual(Job.objects.count(), 0)
        TranslationPreference.objects.create(owner=self.a, mode="filtered")
        accept(self.feed, dict(title="new"))
        self.assertEqual(Job.objects.get().paper.title, "new")

    def test_invite_quota_history_and_isolation(self):
        from django.utils import timezone
        from datetime import timedelta
        from .models import Invite
        from django.test import Client

        codes = [self.post("invite").json()["code"] for _ in range(3)]
        self.assertEqual(self.post("invite").status_code, 400)
        self.assertEqual(self.post("invites").json()["limit"], 3)
        self.assertEqual(
            {i["code"] for i in self.post("invites").json()["invites"]}, set(codes)
        )
        self.assertFalse(Invite.objects.filter(encrypted_code__in=codes).exists())
        self.assertNotIn(codes[0], self.post("state").content.decode())
        self.client.force_login(self.b)
        self.assertEqual(self.post("invites").json()["invites"], [])
        self.assertEqual(self.post("invite").status_code, 200)

        def register(name, code):
            return Client().post(
                "/api/register",
                dict(username=name, password="securesample111", code=code),
                content_type="application/json",
            )

        self.assertEqual(register("new_user", codes[0]).status_code, 200)
        self.assertFalse(User.objects.get(username="new_user").is_staff)
        self.assertEqual(register("reuse", codes[0]).status_code, 400)
        self.client.force_login(self.a)
        history = self.post("invites").json()["invites"]
        self.assertEqual(len(history), 3)
        self.assertEqual(
            (history[-1]["status"], history[-1]["username"], history[-1]["code"]),
            ("used", "new_user", codes[0]),
        )
        self.assertEqual(self.post("invite").status_code, 200)
        self.assertEqual(self.post("invite").status_code, 400)
        Invite.objects.filter(pk=history[0]["id"]).update(
            expires=timezone.now() - timedelta(hours=1)
        )
        self.assertEqual(register("expired", codes[2]).status_code, 400)
        self.assertEqual(self.post("invite").status_code, 200)
        rows = self.post("invites").json()["invites"]
        self.assertEqual(sum(i["status"] == "active" for i in rows), 3)
        self.assertTrue(
            any(i["status"] == "expired" and i["code"] == codes[2] for i in rows)
        )
        self.assertEqual(len(rows), 5)

    def test_legacy_invite_recovery_and_replacement(self):
        from .models import Invite
        from hashlib import sha256
        from django.utils import timezone
        from datetime import timedelta

        expiry = timezone.now() + timedelta(days=2)

        def legacy(code):
            return Invite.objects.create(
                issuer=self.a, expires=expiry, digest=sha256(code.encode()).hexdigest()
            )

        old = legacy("original")
        second = legacy("second")
        self.client.force_login(self.b)
        self.assertEqual(
            self.post("invite-restore", id=old.pk, code="original").status_code, 400
        )
        self.assertEqual(
            self.post("invite-replace", id=old.pk, confirmed=True).status_code, 400
        )
        self.client.force_login(self.a)
        self.assertEqual(
            self.post("invite-restore", id=old.pk, code="typo").status_code, 400
        )
        self.assertEqual(
            self.post("invite-restore", id=old.pk, code="original").status_code, 200
        )
        self.assertEqual(
            self.post("invite-replace", id=old.pk, confirmed=True).status_code, 400
        )
        self.assertEqual(self.post("invite-replace", id=second.pk).status_code, 400)
        self.assertEqual(
            self.post("invite-replace", id=second.pk, confirmed=True).status_code, 200
        )
        codes = {i["id"]: i["code"] for i in self.post("invites").json()["invites"]}
        self.assertEqual(codes[old.pk], "original")
        self.assertEqual(len(codes[second.pk]), 32)
        self.assertEqual(len(codes), 2)
        second.refresh_from_db()
        self.assertEqual(second.expires, expiry)
        self.assertEqual(second.digest, sha256(codes[second.pk].encode()).hexdigest())
        self.assertNotEqual(second.digest, sha256(b"second").hexdigest())

    @override_settings(
        LOCAL_MODEL_URL="http://127.0.0.1:11439/v1", LOCAL_OLLAMA_MODEL="qwen3.5:27b"
    )
    def test_ollama_binding(self):
        from .network import chat

        provider = Provider(
            owner=self.a, model="qwen3.5:27b", url="http://127.0.0.1:11439/v1"
        )
        with patch(
            "desk.network.request",
            return_value=json.dumps(
                dict(message=dict(content="译文"), prompt_eval_count=4, eval_count=2)
            ),
        ) as request:
            self.assertEqual(chat(provider, "translate", "test"), ("译文", 6))
            url, body = request.call_args.args
            self.assertEqual(url, "http://127.0.0.1:11439/api/chat")
            self.assertFalse(body["think"])
            self.assertFalse(body["stream"])
        provider.model = "wrong"
        with self.assertRaisesRegex(ValueError, "本地模型 ID"):
            chat(provider, "translate", "test")

    @patch("desk.tasks.chat")
    @patch("desk.tasks.search")
    def test_ten_candidates_file_three_discard_seven(self, search, chat):
        from .tasks import sync_feed
        from .models import PaperKey

        provider = Provider.objects.create(owner=self.a, name="Mock")
        for kind in ("screen", "title"):
            Binding.objects.create(owner=self.a, task=kind, provider=provider)
        TranslationPreference.objects.create(owner=self.a, mode="all")
        self.feed.sources = ["arXiv"]
        self.feed.save()
        rows = [
            dict(
                title=f"Model {i}",
                doi=f"10.1234/ABC{i}",
                url=f"https://arxiv.org/abs/2601.0000{i}v1",
            )
            for i in range(10)
        ]
        search.return_value = rows
        self.assertIn("新增 10 篇", sync_feed(self.feed))
        ids = list(Paper.objects.order_by("id").values_list("id", flat=True))
        self.assertEqual(Job.objects.count(), 20)
        chat.return_value = ('{"rating":"相关","reason":"研究统一模型"}', 1)
        while process_one():
            pass
        self.assertEqual(chat.call_count, 20)
        self.post("bulk", op="inbox", value=False, ids=ids[:3])
        self.post("bulk", op="delete", ids=ids[3:])
        state = self.post("state").json()
        self.assertEqual((len(state["papers"]), len(state["trash"])), (3, 7))
        self.assertTrue(all(not p["inbox"] for p in state["papers"]))
        self.assertIn("跳过 10 篇", sync_feed(self.feed))
        other = Feed.objects.create(
            owner=self.a, name="other", criteria="other", sources=["OpenAlex"]
        )
        self.assertIn("新增 0 篇", sync_feed(other))
        self.assertEqual(Match.objects.filter(feed=other).count(), 0)
        self.assertEqual(
            self.post("bulk", op="purge", ids=ids, confirmed=True).status_code, 200
        )
        self.assertEqual(Paper.objects.count(), 3)
        self.assertEqual(PaperKey.objects.filter(paper=None).count(), 21)
        self.assertIn("新增 0 篇", sync_feed(self.feed))
        self.assertIn("新增 0 篇", sync_feed(other))
        self.assertEqual(
            accept(other, dict(title="Different", doi="https://doi.org/10.1234/abc4")),
            0,
        )
        self.assertEqual(
            accept(
                other,
                dict(title="Different", pdf="https://arxiv.org/pdf/2601.00005v2.pdf"),
            ),
            0,
        )
        self.assertEqual(accept(other, dict(title="MODEL — 6")), 0)
        self.assertFalse(process_one())
        self.assertEqual(chat.call_count, 20)
        self.assertEqual(accept(Feed.objects.create(owner=self.b), rows[5]), 1)
        self.assertEqual(self.post("paper", **rows[5]).status_code, 200)
        self.assertEqual(Paper.objects.filter(owner=self.a, inbox=False).count(), 4)

    def test_trash_restore_and_files(self):
        from pathlib import Path

        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path):
            p = Paper.objects.create(
                owner=self.a,
                uid="one",
                title="Study",
                score=5,
                notes="Keep",
                status="已读",
            )
            folder = Folder.objects.create(owner=self.a, name="Library")
            p.folders.add(folder)
            store_pdf(p, b"%PDF-1.4\n%%EOF")
            p.refresh_from_db()
            file = Path(p.file.path)
            url = "/pdf/" + str(p.pk)

            def bulk(op, **kwargs):
                return self.post("bulk", op=op, ids=[p.pk], **kwargs).status_code

            self.assertEqual(bulk("purge", confirmed=True), 400)
            self.assertEqual(bulk("delete"), 200)
            self.assertEqual(self.client.get(url).status_code, 404)
            self.assertEqual(bulk("purge"), 400)
            self.assertEqual(bulk("score", value=1), 400)
            self.assertEqual(self.post("paper", title="Study").status_code, 400)
            self.client.force_login(self.b)
            self.assertFalse(self.post("state").json()["trash"])
            self.assertEqual(bulk("restore"), 400)
            self.assertEqual(bulk("purge", confirmed=True), 400)
            self.client.force_login(self.a)
            self.assertEqual(bulk("restore"), 200)
            self.assertEqual(self.client.get(url).status_code, 200)
            row = self.post("state").json()["papers"][0]
            self.assertEqual(
                (row["notes"], row["score"], row["folders"], row["status"]),
                ("Keep", 5, [folder.pk], "已读"),
            )
            self.assertEqual(bulk("delete"), 200)
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(bulk("purge", confirmed=True), 200)
                self.assertTrue(file.exists())
            self.assertFalse(file.exists())

    @patch("desk.tasks.search")
    def test_queued_screen_and_expiry_skip_trash(self, search):
        from .tasks import sync_feed, expire_candidates
        from django.utils import timezone
        from datetime import timedelta

        self.feed.filters = {"retention": 1}
        self.feed.sources = ["PubMed"]
        self.feed.save()
        search.return_value = [self.data]
        model = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="screen", provider=model)
        sync_feed(self.feed)
        p = Paper.objects.get()
        self.assertEqual(Job.objects.count(), 1)
        self.post("bulk", op="delete", ids=[p.id])
        sync_feed(self.feed)
        self.assertFalse(Job.objects.exists())
        expire_candidates(timezone.now() + timedelta(days=10))
        self.assertEqual(self.post("bulk", op="restore", ids=[p.id]).status_code, 200)
        sync_feed(self.feed)
        expire_candidates(timezone.now() + timedelta(days=10))
        self.assertTrue(Paper.objects.get().inbox)
        self.assertFalse(Job.objects.exists())

    def test_queue_overview_and_retry(self):
        paper = Paper.objects.create(owner=self.a, title="Study", uid="a")
        other = Job.objects.create(owner=self.b, kind="title", state="failed")
        download = Job.objects.create(
            owner=self.a, kind="download", paper=paper, state="failed"
        )
        old = Job.objects.create(
            owner=self.a,
            kind="summary",
            paper=paper,
            state="failed",
            info="error",
            fill_only=True,
        )
        Job.objects.bulk_create(
            [
                Job(owner=self.a, kind="title", state="done", paper=paper)
                for i in range(160)
            ]
        )
        running = Job.objects.create(
            owner=self.a, kind="screen", state="running", paper=paper, feed=self.feed
        )

        def action(op, **data):
            return self.post("job-action", scope="background", op=op, **data)

        result = self.post("jobs", scope="background").json()
        self.assertEqual(
            result["counts"],
            dict(all=162, done=160, running=1, queued=0, paused=0, failed=1),
        )
        self.assertEqual(len(result["rows"]), 25)
        self.assertEqual(result["rows"][0]["id"], running.pk)
        self.assertEqual(
            len(
                self.post("jobs", scope="background", state="done", page=7).json()[
                    "rows"
                ]
            ),
            10,
        )
        self.assertEqual(
            self.post("jobs", scope="background", state="failed").json()["rows"][0][
                "id"
            ],
            old.id,
        )
        self.assertEqual(self.post("jobs", scope="download").json()["counts"]["all"], 1)
        self.assertEqual(action("retry", id=other.pk).status_code, 400)
        self.assertEqual(
            action(
                "delete", id=running.pk, confirmed=True, state="running"
            ).status_code,
            400,
        )
        self.assertEqual(action("retry_failed").json()["count"], 1)
        old.refresh_from_db()
        self.assertTrue(old.fill_only)
        self.assertEqual((old.state, old.info), ("queued", ""))
        self.assertEqual(action("retry_failed").status_code, 400)
        self.assertEqual(Job.objects.filter(state="queued").count(), 1)
        self.assertEqual(action("clear_done").status_code, 400)
        self.assertEqual(action("clear_done", confirmed=True).json()["count"], 160)
        self.assertEqual(Job.objects.filter(state="failed").count(), 2)
        self.assertTrue(Paper.objects.filter(pk=paper.pk).exists())

    @patch("desk.tasks.run", return_value="ok")
    def test_queue_pause_and_user_scope(self, run):
        from .tasks import enqueue

        paper = Paper.objects.create(owner=self.a, title="Study", uid="a")

        def action(op, **data):
            return self.post("job-action", scope="background", op=op, **data)

        enqueue(self.a, "title", paper)
        j = Job.objects.get()
        self.assertEqual(action("pause", id=j.pk).status_code, 200)
        self.assertFalse(enqueue(self.a, "title", paper))
        self.assertEqual(action("pause_queue").status_code, 200)
        self.assertTrue(self.post("jobs", scope="background").json()["paused"])
        enqueue(self.a, "summary", paper)
        enqueue(self.a, "download", paper)
        enqueue(self.b, "sync", feed=Feed.objects.create(owner=self.b))
        self.assertTrue(process_one())
        self.assertTrue(process_one())
        self.assertFalse(process_one())
        self.assertEqual(Job.objects.filter(state="done").count(), 2)
        self.assertEqual(action("resume_queue").status_code, 200)
        self.assertTrue(process_one())
        self.assertFalse(process_one())
        self.assertEqual(action("resume", id=j.pk).status_code, 200)
        self.assertTrue(process_one())
        self.assertEqual(run.call_count, 4)

    @patch("desk.tasks.search")
    def test_queue_deletion_and_first_timestamp(self, search):
        from .tasks import enqueue, schedule, sync_feed

        self.feed.sources = ["arXiv"]
        self.feed.hour = 0
        self.feed.save()

        def remove(j):
            return self.post(
                "job-action",
                scope="background",
                op="delete",
                id=j.pk,
                state=j.state,
                confirmed=True,
            )

        enqueue(self.a, "sync", feed=self.feed)
        self.assertEqual(remove(Job.objects.get()).status_code, 200)
        schedule()
        self.assertEqual(
            self.post("jobs", scope="background").json()["counts"]["all"], 0
        )
        provider = Provider.objects.create(owner=self.a, name="Mock")
        Binding.objects.create(owner=self.a, task="screen", provider=provider)
        search.return_value = [self.data]
        sync_feed(self.feed)
        row = self.post("state").json()["papers"][0]
        task = Job.objects.get(kind="screen")
        self.client.force_login(self.b)
        self.assertEqual(remove(task).status_code, 400)
        self.client.force_login(self.a)
        self.assertEqual(remove(task).status_code, 200)
        sync_feed(self.feed)
        self.assertFalse(Job.objects.filter(state="queued").exists())
        self.post("bulk", op="inbox", value=False, ids=[row["id"]])
        self.assertEqual(
            row["created"], self.post("state").json()["papers"][0]["created"]
        )

    def test_pin_and_new_folder_from_inbox(self):
        from .tasks import expire_candidates
        from datetime import timedelta
        from django.utils import timezone

        self.feed.filters = {"retention": 1}
        self.feed.save()
        accept(self.feed, self.data)
        p = Paper.objects.get()
        self.client.force_login(self.b)
        self.assertEqual(
            self.post("bulk", op="pin", value=True, ids=[p.pk]).status_code, 400
        )
        self.client.force_login(self.a)
        self.assertEqual(
            self.post("bulk", op="pin", value=True, ids=[p.pk]).status_code, 200
        )
        self.assertTrue(self.post("state").json()["papers"][0]["pinned_at"])
        expire_candidates(timezone.now() + timedelta(days=2))
        self.assertTrue(Paper.objects.get().inbox)
        self.assertEqual(
            self.post("folder", name="精读", file_ids=[p.pk]).status_code, 200
        )
        self.assertFalse(Paper.objects.get().inbox)
        self.assertEqual(p.folders.get().name, "精读")
        self.assertTrue(Paper.objects.get().pinned_at)
        self.post("bulk", op="pin", value=False, ids=[p.pk])
        self.assertIsNone(Paper.objects.get().pinned_at)

    @patch("desk.tasks.request", return_value=b"%PDF-1.4\n%%EOF")
    def test_auto_download(self, request):
        from pathlib import Path
        from django.utils import timezone
        from datetime import timedelta
        from .tasks import expire_candidates

        self.feed.filters = {"retention": 1}
        self.feed.save()
        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path):
            row = dict(self.data, pdf="https://example.org/paper.pdf")
            self.assertFalse(self.post("state").json()["auto_download"])
            accept(self.feed, row)
            self.assertFalse(Job.objects.exists())
            TranslationPreference.objects.create(owner=self.a, mode="filtered")
            self.post("auto-download", enabled=True)
            self.assertTrue(self.post("state").json()["auto_download"])
            self.assertEqual(TranslationPreference.for_user(self.a), "filtered")
            self.assertEqual(self.post("download-inbox").json()["count"], 1)
            self.assertEqual(self.post("download-inbox").json()["count"], 0)
            process_one()
            paper = Paper.objects.get()
            self.assertTrue(paper.automatic_file)
            file = Path(paper.file.path)
            self.assertTrue(file.exists())
            self.assertTrue(Paper.unhandled(self.a).exists())
            self.assertFalse(accept(self.feed, row))
            self.assertFalse(process_one())
            accept(self.feed, dict(title="New study", pdf=row["pdf"]))
            self.assertTrue(process_one())
            self.assertEqual(request.call_count, 2)
            self.post("paper", title="Added from search", pdf=row["pdf"])
            self.assertTrue(process_one())
            self.assertEqual(request.call_count, 3)
            self.client.force_login(self.b)
            self.assertFalse(self.post("state").json()["auto_download"])
            with self.captureOnCommitCallbacks(execute=True):
                expire_candidates(timezone.now() + timedelta(days=2))
            self.assertFalse(file.exists())
            self.assertEqual(Paper.objects.get().title, "Added from search")

    @patch("desk.views.extract", return_value={"page": 4})
    def test_method_preview(self, extract):
        from .figures import candidates

        xml = b"""<doc><page width="610" height="800">
        <block xMin="311" yMin="380" xMax="552" yMax="410">Figure 1. Comparison of existing methods</block>
        <block xMin="58" yMin="270" xMax="552" yMax="310">Figure 3. Overview of our model architecture</block>
        </page></doc>"""
        self.assertEqual([c[2] for c in candidates(xml)], ["3"])
        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path):
            accept(self.feed, self.data)
            p = Paper.objects.get()
            self.assertEqual(self.post("figure", id=p.pk).status_code, 400)
            store_pdf(p, b"%PDF-1.4\n%%EOF")
            self.client.force_login(self.b)
            self.assertEqual(self.post("figure", id=p.pk).status_code, 400)
            self.client.force_login(self.a)
            self.assertEqual(self.post("figure", id=p.pk).json()["figure"]["page"], 4)
            self.assertIsNone(Paper.objects.get().opened)
            self.post("bulk", op="delete", ids=[p.pk])
            self.assertEqual(self.post("figure", id=p.pk).status_code, 400)
            extract.assert_called_once()

    @patch("desk.sources.get")
    def test_openalex_alternative_open_pdf(self, get):
        from .sources import openalex

        item = dict(
            title="Test article",
            authorships=[],
            id="W1",
            best_oa_location={"pdf_url": None},
            locations=[
                dict(is_oa=False, pdf_url="https://example.org/closed"),
                dict(is_oa=True, pdf_url="https://arxiv.org/pdf/2610.21539"),
            ],
        )
        get.return_value.json.return_value = dict(results=[item])
        self.assertEqual(openalex("Test")[0]["pdf"], "https://arxiv.org/pdf/2610.21539")
        item["best_oa_location"]["pdf_url"] = "https://example.org/preferred"
        self.assertEqual(openalex("Test")[0]["pdf"], "https://example.org/preferred")
        item["best_oa_location"] = None
        item["locations"].pop()
        self.assertFalse(openalex("Test")[0]["pdf"])

    def test_upload_confirmation_version(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from pathlib import Path

        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path):
            p = Paper.objects.create(owner=self.a, title="Paper", uid="one")

            def upload(version, data=b"%PDF-1.4\nUpdated\n%%EOF"):
                return self.client.post(
                    "/api/upload",
                    dict(
                        id=str(p.pk),
                        file=SimpleUploadedFile(
                            "new.pdf", data, content_type="application/pdf"
                        ),
                        expected_version=version,
                    ),
                )

            store_pdf(p, b"%PDF-1.4\nOld\n%%EOF", automatic=True)
            p.refresh_from_db()
            previous = Path(p.file.path)
            self.assertEqual(upload("").status_code, 400)
            version = self.post("state").json()["papers"][0]["file_version"]
            self.assertEqual(upload(version, b"invalid").status_code, 400)
            self.assertIn(b"Old", previous.read_bytes())
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(upload(version).status_code, 200)
            self.assertFalse(previous.exists())
            p.refresh_from_db()
            self.assertFalse(p.automatic_file)
            self.assertIn(b"Updated", Path(p.file.path).read_bytes())
            self.assertEqual(upload(version).status_code, 400)

    @override_settings(LOCAL_MODEL_URL="http://127.0.0.1:11439/v1")
    @patch("desk.tasks.chat", return_value=("图 3. (A) 模型框架。(B) 自适应表示。", 11))
    def test_caption_translation(self, chat):
        from .figures import candidates
        from django.conf import settings

        original = (
            "Figure 3. Overview of our framework. " + "token " * 70 + "transitions."
        )
        block = (
            '<block xMin="60" yMin="380" xMax="550" yMax="430">' + original + "</block>"
        )
        xml = (
            '<doc><page width="610" height="800">' + block + "</page></doc>"
        ).encode()
        self.assertEqual(next(candidates(xml))[3], original)
        fig = {"caption": original, "page": 4, "number": "3"}
        model = Provider.objects.create(
            owner=self.a, url=settings.LOCAL_MODEL_URL, model="test"
        )
        Binding.objects.create(owner=self.a, provider=model, task="translation")
        pref = TranslationPreference.objects.create(owner=self.a, mode="all")
        p = Paper.objects.create(owner=self.a, title="Paper", uid="paper")
        with TemporaryDirectory() as path, override_settings(MEDIA_ROOT=path), patch(
            "desk.views.extract", return_value=fig
        ), patch("desk.tasks.extract", return_value=fig):
            store_pdf(p, b"%PDF-1.4\n%%EOF")

            def preview():
                return self.post("figure", id=p.pk, auto_caption=True).json()

            self.assertTrue(preview()["queued"])
            self.assertFalse(preview()["queued"])
            self.assertTrue(process_one())
            self.assertEqual(json.loads(chat.call_args.args[2]), {"caption": original})
            self.assertFalse(preview()["queued"])
            row = self.post("state").json()["papers"][0]
            self.assertTrue(row["caption_zh"].startswith("图 3"))
            self.assertEqual(row["translation"], "")
            self.assertEqual(chat.call_count, 1)
            self.client.force_login(self.b)
            self.assertEqual(
                self.post("caption", id=p.pk, version=row["file_version"]).status_code,
                400,
            )
            self.client.force_login(self.a)
            store_pdf(p, b"%PDF-1.4\nnew\n%%EOF")
            self.assertEqual(Paper.objects.get().caption_zh, "")
            self.assertEqual(
                self.post("caption", id=p.pk, version=row["file_version"]).status_code,
                400,
            )
            self.assertTrue(preview()["queued"])
            model.url = "https://example.org/v1"
            model.save()
            process_one()
            self.assertEqual(chat.call_count, 1)
            self.assertFalse(preview()["queued"])
            version = self.post("state").json()["papers"][0]["file_version"]
            self.assertEqual(
                self.post("caption", id=p.id, version=version).status_code, 200
            )
            chat.side_effect = lambda *args: (
                store_pdf(p, b"%PDF-1.4\nthird\n%%EOF") or "旧图注",
                1,
            )
            process_one()
            self.assertEqual(Paper.objects.get().caption_zh, "")
            self.assertEqual(chat.call_count, 2)
