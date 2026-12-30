from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import SimpleTestCase, TestCase, override_settings

from . import local_model as local
from .models import Provider

URL = "http://127.0.0.1:11442/v1"
MODEL = "qwen4-35b-a3b"


class GPUOverrideTests(SimpleTestCase):
    def test_runtime_override_and_restore_after_failure(self):
        card = dict(id=2, uuid="GPU-12345678-1234-1234-1234-123456789abc")
        with TemporaryDirectory() as tmp, patch.object(
            local, "command"
        ) as run, patch.object(local, "engine"), patch.object(
            local.time, "sleep"
        ), patch.object(
            local, "service"
        ) as service:
            path = Path(tmp) / "test.conf"
            with patch.object(local, "OVERRIDE", path):
                service.return_value = (True, 2)
                local.switch_gpu(card, True)
                content = path.read_text()
                self.assertIn('strata-gpu.sh" 2 ' + card["uuid"], content)
                service.return_value = (False, 2)
                with self.assertRaisesRegex(ValueError, "未就绪"):
                    local.switch_gpu(dict(card, id=1), True)
                self.assertEqual(path.read_text(), content)
                run.assert_called_with(
                    "systemctl", "--user", "restart", local.UNIT, timeout=35
                )


@override_settings(LOCAL_MODEL_URL=URL)
@patch.object(local, "STRATA_MODEL", MODEL)
class LocalModelTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enter_settings = override_settings(DATA=Path(temp.name))
        self.enter_settings.enable()
        self.addCleanup(self.enter_settings.disable)
        self.user = User.objects.create_user("test", is_staff=True)
        self.client.force_login(self.user)
        self.p = Provider.objects.create(owner=self.user, url=URL, model=MODEL)
        self.card = dict(id=1, name="RTX", free=31500, total=32000, uuid="GPU-test")
        for name in ("cards", "engine", "service", "switch_gpu", "check_gateway"):
            mock = patch.object(local, name)
            setattr(self, name, mock.start())
            self.addCleanup(mock.stop)
        self.cards.return_value = [self.card]
        self.service.return_value = (True, 3)
        self.engine.return_value = {"loaded": False}

    def post(self, op, gpu=1):
        return self.client.post(
            "/api/local-model",
            {"id": self.p.pk, "op": op, "gpu": gpu},
            content_type="application/json",
        )

    def test_view_only_never_loads(self):
        snapshot = self.client.post(
            "/api/state", {}, content_type="application/json"
        ).json()
        self.assertTrue(snapshot["models"][0]["local"])
        self.engine.assert_not_called()
        info = self.post("status").json()
        self.assertFalse(info["loaded"])
        self.assertTrue(info["gateway"])
        self.assertNotIn("uuid", info["cards"][0])
        self.engine.assert_called_once_with("status")
        self.switch_gpu.assert_not_called()

    def test_administrator_scope(self):
        self.user.is_staff = False
        self.user.save()
        self.assertEqual(self.post("start").status_code, 400)
        self.assertEqual(self.post("stop").status_code, 400)
        self.assertEqual(self.post("status").json()["cards"], [])
        self.cards.assert_not_called()
        self.client.force_login(User.objects.create_user("other", is_staff=True))
        self.assertEqual(self.post("start").status_code, 400)
        self.switch_gpu.assert_not_called()

    def test_exact_provider(self):
        self.p.model = "other"
        self.p.save()
        self.assertEqual(self.post("start").status_code, 400)
        self.assertFalse(self.post("status").json()["managed"])
        self.p.url = URL + "/other"
        self.p.save()
        self.assertEqual(self.post("status").status_code, 400)
        self.engine.assert_not_called()

    def test_invalid_or_full_gpu(self):
        for gpu in ("1", True, -1, 7, None):
            self.assertEqual(self.post("start", gpu).status_code, 400)
        self.card["free"] = 520
        error = self.post("start").json()["error"]
        self.assertIn("显存不足", error)
        self.assertIn("520", error)
        self.switch_gpu.assert_not_called()
        self.assertTrue(
            all(args[0] == "status" for args, _ in self.engine.call_args_list)
        )

    def test_switch_start_and_unload(self):
        self.service.side_effect = [(True, 3), (True, 1), (True, 1), (True, 1)]
        self.engine.side_effect = [
            {"loaded": loaded} for loaded in (False, True, True, True, False, False)
        ]
        info = self.post("start").json()
        self.assertTrue(info["loaded"])
        self.assertEqual(info["gpu"], 1)
        self.switch_gpu.assert_called_once_with(self.card, True)
        self.assertFalse(self.post("stop").json()["loaded"])
        self.assertEqual(
            [args[0] for args, _ in self.engine.call_args_list],
            ["status", "load", "status", "status", "unload", "status"],
        )

    def test_busy_or_loaded_cannot_switch(self):
        self.engine.return_value = {"loaded": True, "activity": {"in_flight": 1}}
        self.assertIn("处理请求", self.post("stop").json()["error"])
        self.engine.return_value = {"loaded": True}
        self.assertIn("先停止", self.post("start").json()["error"])
        self.switch_gpu.assert_not_called()

    def test_gateway_failure_does_not_hide_engine(self):
        self.check_gateway.side_effect = ValueError("API Key 无效")
        self.engine.return_value = {"loaded": True}
        data = self.post("status").json()
        self.assertTrue(data["loaded"])
        self.assertFalse(data["gateway"])
        self.assertIn("API Key", data["errors"][0])
        self.assertEqual(self.post("start").status_code, 400)
