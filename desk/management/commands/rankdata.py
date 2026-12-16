from hashlib import sha256
import requests
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

BASE = "https://raw.githubusercontent.com/hitfyd/ShowJCR/1e537a2717b81e6595b70c493d86adf2c4612934/中科院分区表及JCR原始数据文件/"
HASHES = {
    "CCF2026": "0104e5431fbf522ca0511a93a6169723831ec7515a9d5efe0f7df415f5157ed8",
    "FQBJCR2025": "481224dca2cacc1cce49afb44c968d734c834e498e5ff054f15efb5a548789fc",
    "JCR2025": "e9a0402f505264a796615bcec697f843af08dbce023ce67164c0f6f4709207c4",
}


class Command(BaseCommand):
    help = "安装或检查服务器本地的分区表，完成后重启 Web 和 worker"

    def handle(self, *args, **opts):
        for stem, digest in HASHES.items():
            path = settings.DATA / (stem + ".csv")
            if path.exists() and sha256(path.read_bytes()).hexdigest() == digest:
                self.stdout.write(stem + " 已校验")
                continue
            response = requests.get(BASE + stem + "-UTF8.csv", timeout=90)
            response.raise_for_status()
            if sha256(response.content).hexdigest() != digest:
                raise CommandError(stem + " 文件校验失败")
            temp = path.with_suffix(".tmp")
            temp.write_bytes(response.content)
            temp.replace(path)
            self.stdout.write(stem + " 已安装")
