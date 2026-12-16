import time
import fcntl
from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import close_old_connections
from desk.models import Job
from desk.tasks import schedule, process_one


class Command(BaseCommand):
    help = "单实例订阅调度和任务处理"

    def handle(self, *args, **options):
        with (settings.DATA / "worker.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            Job.objects.filter(state="running").update(state="queued")
            last = 0
            while True:
                close_old_connections()
                if time.monotonic() - last >= 60 or not last:
                    schedule()
                    last = time.monotonic()
                if not process_one():
                    time.sleep(2)
