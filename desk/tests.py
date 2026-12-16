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

    def test_failure_retry_and_filing(self):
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
