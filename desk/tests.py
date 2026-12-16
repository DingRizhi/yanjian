"""Regression checks for user boundaries and asynchronous model work."""

import json
from tempfile import TemporaryDirectory
from unittest.mock import patch
from django.contrib.auth.models import User
from django.test import TestCase, override_settings
from .models import Binding, Feed, Folder, Job, Match, Paper, Provider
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
            ("inbox", False),
            ("opened", timezone.now()),
            ("file", "saved.pdf"),
        ]:
            accept(self.feed, {"title": field})
            Paper.objects.filter(title=field).update(**{field: value})
        accept(self.feed, {"title": "expired"})
        expire_candidates(timezone.now() + timedelta(days=8))
        self.assertEqual(Paper.objects.count(), 6)
        self.assertEqual(accept(self.feed, {"title": "expired"}), 0)
        self.assertTrue(Match.objects.filter(feed=other).exists())
        self.assertFalse(Paper.objects.filter(title="expired").exists())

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
            }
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
