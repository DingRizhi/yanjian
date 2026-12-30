import json
from collections import Counter
from hashlib import sha256
from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.core.validators import URLValidator
from django.db import transaction, IntegrityError
from django.http import JsonResponse, FileResponse, Http404
from django.urls import path
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_POST
from .management.commands.invite import issue, history, resolve_legacy
from .identity import remember
from .local_model import manage
from .figures import extract
from .queue import visible_jobs, job_list, control
from .models import (
    PaperKey,
    Folder,
    Paper,
    Feed,
    Job,
    Provider,
    Invite,
    Binding,
    TranslationPreference,
)
from .network import cipher, chat, MAX_PDF
from .sources import lookup, SOURCES, search, query_expression
from .ranking import options, publication_fields, publication_info
from .tasks import (
    PROMPTS,
    FIELDS,
    enqueue,
    auto_download,
    automatic_caption,
    caption_binding,
    enrich,
    translation_tasks,
    find_paper,
    uid,
    store_pdf,
    error_message,
)

TEXT = [
    "title",
    "zh",
    "authors",
    "date",
    "source",
    "doi",
    "url",
    "pdf",
    "abstract",
    "translation",
    "summary",
    "notes",
]
validate_url = URLValidator(schemes=["https", "http"])


def required(d, key):
    value = d.get(key, "").strip()
    if not value:
        raise ValueError("请填写必填项")
    return value


def password(d):
    value = d["password"]
    if not 10 <= len(value) <= 200:
        raise ValueError("密码长度应为 10 至 200 位")
    return value


def sign_in(request, d, action):
    key = "auth-" + request.META["REMOTE_ADDR"]
    if cache.get(key, 0) >= 15:
        raise ValueError("尝试过于频繁，请稍后再试")
    cache.set(key, cache.get(key, 0) + 1, 300)
    name = required(d, "username")
    if action == "register":
        with transaction.atomic():
            invite = (
                Invite.objects.select_for_update()
                .filter(
                    digest=sha256(required(d, "code").encode()).hexdigest(),
                    used_at__isnull=True,
                    expires__gt=timezone.now(),
                )
                .first()
            )
            if not invite or (
                invite.admin and User.objects.filter(is_staff=True).exists()
            ):
                raise ValueError("邀请码已失效")
            User._meta.get_field("username").clean(name, None)
            user = User.objects.create_user(
                name, password=password(d), is_staff=invite.admin
            )
            invite.used_at = timezone.now()
            invite.used_by = user
            invite.save(update_fields=["used_at", "used_by"])
    else:
        user = authenticate(request, username=name, password=d["password"])
        if not user:
            raise ValueError("用户名或密码错误")
    login(request, user)
    cache.delete(key)


def snapshot(user):
    if not user.is_authenticated:
        return {"user": None}

    def own(model):
        return model.objects.filter(owner=user)

    papers = []
    trash = []
    for p in (
        own(Paper)
        .exclude(trashed_at=None)
        .order_by("-trashed_at", "-id")
        .only("title", "zh", "doi", "file", "trashed_at", "inbox", "score")
        .prefetch_related("folders")
    ):
        trash.append(
            dict(
                id=p.pk,
                title=p.title,
                zh=p.zh,
                doi=p.doi,
                score=p.score,
                saved=bool(p.file),
                inbox=p.inbox,
                trashed_at=p.trashed_at,
                folders=[f.pk for f in p.folders.all()],
            )
        )
    for p in (
        own(Paper)
        .filter(trashed_at=None)
        .order_by("-id")
        .prefetch_related("folders", "match_set__feed")
    ):
        item = {
            k: getattr(p, k)
            for k in TEXT
            + [
                "id",
                "inbox",
                "star",
                "score",
                "pinned_at",
                "caption_zh",
                "opened",
                "status",
                "created",
                "published",
                "ranks",
            ]
        }
        item.update(
            metrics=publication_info(p.source, p.venue)[1] if p.published else {},
            saved=bool(p.file),
            file_version=(
                sha256(p.file.name.encode()).hexdigest()[:16] if p.file else ""
            ),
            folders=[f.pk for f in p.folders.all()],
            matches=[
                dict(
                    feed_id=m.feed_id,
                    feed=m.feed.name,
                    rating=m.rating,
                    reason=m.reason,
                )
                for m in p.match_set.all()
                if m.feed.owner_id == user.pk
            ],
        )
        papers.append(item)
    jobs = visible_jobs(user)
    active_jobs = jobs.filter(state__in=["running", "queued"])
    feeds = list(own(Feed).values())
    active = dict(
        jobs.filter(kind="sync", state__in=["queued", "running", "paused"]).values_list(
            "feed_id", "state"
        )
    )
    for feed in feeds:
        feed["sync_state"] = active.get(feed["id"])
    return dict(
        user=user.username,
        auto_translate=TranslationPreference.for_user(user),
        auto_download=TranslationPreference.objects.filter(
            owner=user, auto_download=True
        ).exists(),
        admin=user.is_staff,
        prompts=PROMPTS,
        papers=papers,
        trash=trash,
        folders=list(own(Folder).values("id", "name", "parent_id")),
        feeds=feeds,
        models=[
            dict(
                m,
                local=bool(
                    settings.LOCAL_MODEL_URL and m["url"] == settings.LOCAL_MODEL_URL
                ),
            )
            for m in own(Provider).values("id", "name", "url", "model")
        ],
        bindings=list(own(Binding).values("task", "provider_id", "prompt")),
        jobs=list(
            jobs.filter(kind__in=["download", "caption"])
            .exclude(state="done")
            .values("id", "paper_id", "state", "kind")
        ),
        busy=active_jobs.count(),
        download_busy=active_jobs.filter(kind="download").count(),
    )


@transaction.atomic
def edit_paper(user, d):
    data = {k: d.get(k, "").strip() for k in TEXT}
    data["title"] = required(d, "title")
    data["summary"] = data["summary"][:100]
    for field in ("url", "pdf"):
        if data[field]:
            validate_url(data[field])
    if d.get("id"):
        p = Paper.objects.get(owner=user, pk=d["id"], trashed_at=None)
        if p.source != data["source"] or p.doi != data["doi"]:
            p.published = False
            p.ranks = []
            p.venue = {}
        for k, v in data.items():
            setattr(p, k, v)
        duplicate = find_paper(user, data)
        if duplicate and duplicate.pk != p.pk:
            raise ValueError("同一文献已存在，请检查文献库、收件箱和回收站")
        p.uid = uid(data)
        p.save()
    else:
        p = find_paper(user, data)
        if p:
            if p.trashed_at:
                raise ValueError("该文献已在回收站，请先恢复")
            remember(p, data, manual=True)
            p.inbox = False
            if not p.pdf and data["pdf"]:
                p.pdf = data["pdf"]
            p.save(update_fields=["inbox", "pdf"])
            auto_download(p)
            return {"id": p.pk, "duplicate": True}
        formal = d.get("published") is True
        venue = d.get("venue") if isinstance(d.get("venue"), dict) else {}
        p = Paper.objects.create(
            owner=user,
            uid=uid(data),
            **publication_fields(
                data["source"], formal, venue.get("kind"), venue.get("issns")
            ),
            **data
        )
        auto_download(p)
        enrich(p)
    remember(p, data, manual=True)
    return {"id": p.pk}


@transaction.atomic
def bulk(user, d):
    op = d["op"]
    qs = Paper.objects.filter(
        owner=user, pk__in=d["ids"], trashed_at__isnull=op not in ("restore", "purge")
    )
    if not qs.exists():
        raise ValueError("请选择文献")
    if op in ("inbox", "star"):
        qs.update(**{op: bool(d["value"])})
    elif op == "status" and d["value"] in ["待读", "在读", "已读"]:
        qs.update(status=d["value"])
    elif op == "pin" and type(d.get("value")) is bool:
        qs.update(pinned_at=timezone.now() if d["value"] else None)
    elif op == "score":
        score = d.get("value")
        if type(score) is not int or not 0 <= score <= 5:
            raise ValueError("评分应为 1 至 5 星，0 表示取消评分")
        qs.update(score=score)
    elif op == "delete":
        Job.objects.filter(
            owner=user, paper__in=qs, state__in=["queued", "paused"]
        ).delete()
        for paper in qs:
            remember(paper, vars(paper))
        qs.update(trashed_at=timezone.now())
    elif op == "restore":
        qs.update(trashed_at=None, restored=True)
    elif op == "purge":
        if d.get("confirmed") is not True:
            raise ValueError("请确认彻底删除")
        PaperKey.objects.filter(owner=user, paper__in=qs).update(paper=None)
        for p in qs:
            if p.file:
                transaction.on_commit(lambda f=p.file: f.storage.delete(f.name))
        qs.delete()
    elif op in ("add", "remove"):
        folder = Folder.objects.get(owner=user, pk=d["value"])
        for p in qs:
            if op == "add":
                p.folders.add(folder)
            else:
                p.folders.remove(folder)
        if op == "add":
            qs.update(inbox=False)
    elif op == "translate_all":
        bindings = translation_tasks(user)
        if not bindings:
            raise ValueError(
                "请先到「模型管理 → 任务分配」为标题翻译、中文速览或摘要翻译选择模型并保存"
            )
        counts = Counter()
        for p in qs.select_related("owner"):
            counts.update(enrich(p, bindings))
        return dict(counts)
    elif op in [*FIELDS, "download"]:
        if op in FIELDS and not Binding.objects.filter(owner=user, task=op).exists():
            raise ValueError("请先在模型管理中为该任务选择模型")
        for p in qs:
            if op == "download" and not p.pdf:
                raise ValueError("请先在编辑中补充 PDF 直链，或上传文件")
            if op in ("summary", "translation") and not p.abstract:
                raise ValueError("请先补充原文摘要")
            enqueue(user, op, p)
    else:
        raise ValueError("未知操作")


def action_for(request, d, action):
    user = request.user

    def own(model):
        return model.objects.filter(owner=user)

    def item(model):
        return own(model).get(pk=d["id"])

    if action == "state":
        return snapshot(user)
    if action in ("login", "register"):
        sign_in(request, d, action)
        return {}
    if not user.is_authenticated:
        raise PermissionError
    if action == "jobs":
        return job_list(user, d)
    if action == "job-action":
        return control(user, d)
    if action == "logout":
        logout(request)
    elif action == "password":
        if not user.check_password(d["old"]):
            raise ValueError("原密码错误")
        user.set_password(password(d))
        user.save()
        update_session_auth_hash(request, user)
    elif action == "invite":
        code = issue(issuer=user)
        return {"code": code, **history(user)}
    elif action == "invites":
        return history(user)
    elif action == "invite-restore":
        resolve_legacy(user, d["id"], required(d, "code"))
        return history(user)
    elif action == "invite-replace":
        if d.get("confirmed") is not True:
            raise ValueError("换新后原邀请码将失效，请先确认")
        resolve_legacy(user, d["id"])
        return history(user)
    elif action == "auto-download":
        if type(d.get("enabled")) is not bool:
            raise ValueError("请指定是否自动下载")
        TranslationPreference.objects.update_or_create(
            owner=user, defaults={"auto_download": d["enabled"]}
        )
    elif action == "download-inbox":
        count = 0
        for paper in (
            own(Paper).filter(inbox=True, trashed_at=None, file="").exclude(pdf="")
        ):
            count += int(enqueue(user, "download", paper, fill_only=True))
        return {"count": count}
    elif action == "figure":
        p = own(Paper).get(pk=d["id"], trashed_at=None)
        if not p.file or not p.file.storage.exists(p.file.name):
            raise ValueError("请先下载或上传 PDF")
        figure = extract(p.file.path)
        queued = False
        if (
            figure
            and d.get("auto_caption") is True
            and not p.caption_zh
            and automatic_caption(p, caption_binding(user))
        ):
            with transaction.atomic():
                if (
                    own(Paper)
                    .filter(pk=p.pk, trashed_at=None, file=p.file.name, caption_zh="")
                    .exists()
                    and not own(Job)
                    .filter(
                        kind="caption",
                        paper=p,
                        state__in=["failed", "paused", "running", "queued"],
                    )
                    .exists()
                ):
                    queued = enqueue(user, "caption", p, fill_only=True)
        return {"figure": figure, "queued": queued}
    elif action == "caption":
        with transaction.atomic():
            p = own(Paper).get(pk=d["id"], trashed_at=None)
            if (
                not p.file
                or d.get("version") != sha256(p.file.name.encode()).hexdigest()[:16]
            ):
                raise ValueError("PDF 已更新，请刷新页面后重试")
            if not caption_binding(user):
                raise ValueError("请在「模型管理」中绑定摘要翻译模型")
            enqueue(user, "caption", p)
    elif action == "lookup":
        return lookup(required(d, "identifier"))
    elif action == "search":
        results = search(d["source"], required(d, "query"), options(d))
        for row in results:
            if row.get("published"):
                row["metrics"] = publication_info(
                    row.get("source", ""), row.get("venue", {})
                )[1]
        return {"results": results}
    elif action == "paper":
        return edit_paper(user, d)
    elif action == "bulk":
        return bulk(user, d) or {}
    elif action == "upload":
        data = request.FILES["file"].read(MAX_PDF + 1)
        with transaction.atomic():
            p = item(Paper)
            version = sha256(p.file.name.encode()).hexdigest()[:16] if p.file else ""
            if d.get("expected_version", version) != version:
                raise ValueError(
                    "这篇文献的附件已变化，请核对后重新确认。原附件已保留。"
                )
            store_pdf(p, data)
    elif action == "folder":
        with transaction.atomic():
            f = item(Folder) if d.get("id") else Folder(owner=user)
            f.name = required(d, "name")
            f.parent = own(Folder).get(pk=d["parent"]) if d.get("parent") else None
            parent = f.parent
            while parent:
                if f.pk == parent.pk:
                    raise ValueError("不能循环嵌套分类")
                parent = parent.parent
            if (
                own(Folder)
                .filter(name=f.name, parent=f.parent)
                .exclude(pk=f.pk)
                .exists()
            ):
                raise ValueError("同级分类已存在")
            f.save()
            if d.get("file_ids") and not d.get("id"):
                bulk(user, dict(op="add", ids=d["file_ids"], value=f.pk))
    elif action in ("folder-delete", "model-delete", "feed-delete"):
        item(
            {"folder-delete": Folder, "model-delete": Provider, "feed-delete": Feed}[
                action
            ]
        ).delete()
    elif action in ("model", "test-draft"):
        p = item(Provider) if d.get("id") else Provider(owner=user)
        url = required(d, "url").rstrip("/")
        validate_url(url)
        if p.pk and p.url != url and not d.get("key") and p.key:
            raise ValueError("变更服务地址请重新输入 API Key")
        p.url, p.model = url, required(d, "model")
        if d.get("key"):
            p.key = cipher.encrypt(d["key"].strip().encode()).decode()
        if action == "test-draft":
            chat(p, "Reply with OK.", "ping")
            return {}
        p.name = required(d, "name")
        p.save()
    elif action == "test":
        chat(item(Provider), "Reply with OK.", "ping")
    elif action == "local-model":
        return manage(item(Provider), user.is_staff, d.get("op"), d.get("gpu"))
    elif action == "bindings":
        with transaction.atomic():
            if "auto_translate" in d:
                mode = d["auto_translate"]
                if mode not in ("off", "all", "filtered"):
                    raise ValueError("请选择订阅自动翻译方式")
                TranslationPreference.objects.update_or_create(
                    owner=user, defaults={"mode": mode}
                )
            for task in PROMPTS:
                b = d[task]
                if not b.get("provider"):
                    own(Binding).filter(task=task).delete()
                else:
                    Binding.objects.update_or_create(
                        owner=user,
                        task=task,
                        defaults={
                            "provider": own(Provider).get(id=b["provider"]),
                            "prompt": b["prompt"],
                        },
                    )
    elif action == "feed":
        f = item(Feed) if d.get("id") else Feed(owner=user)
        original_criteria = f.criteria
        f.name, f.query, f.criteria = (
            required(d, "name"),
            required(d, "query"),
            d["criteria"].strip(),
        )
        f.hour = int(d["hour"])
        f.sources = [s for s in SOURCES if s in d["sources"]]
        f.filters = options(d)
        priority = d.get("priority", "").strip()
        if priority:
            if len(priority) > 240:
                raise ValueError("订阅优先词最多 240 个字符")
            f.filters["priority"] = priority
        if f.filters["published"] and f.sources == ["arXiv"]:
            raise ValueError("刊会筛选需要同时选择 PubMed 或 OpenAlex")
        if "arXiv" in f.sources or f.filters.get("title_abstract"):
            query_expression(f.query, "arXiv", f.filters.get("title_abstract"))
        if not f.sources or not 0 <= f.hour <= 23:
            raise ValueError("请选择来源和订阅时间")
        with transaction.atomic():
            if f.criteria and d.get("screen_provider"):
                provider = own(Provider).get(pk=d["screen_provider"])
                binding, _ = Binding.objects.get_or_create(
                    owner=user, task="screen", defaults={"provider": provider}
                )
                if binding.provider_id != provider.pk:
                    raise ValueError(
                        "订阅筛选模型已在其他页面设置，请重新打开此订阅确认。"
                    )
            can_screen = own(Binding).filter(task="screen").exists()
            if f.pk and own(Job).filter(kind="sync", feed=f, state="running").exists():
                raise ValueError("此订阅正在检索，请等本次检索结束再保存")
            f.save()
            if d.get("sync_now") is True:
                enqueue(user, "sync", feed=f)
            if original_criteria != f.criteria:
                for match in f.match_set.select_related("paper").filter(
                    paper__in=Paper.unhandled(user)
                ):
                    match.rating = "待确认"
                    match.reason = ""
                    match.save(update_fields=["rating", "reason"])
                    if f.criteria and can_screen:
                        enqueue(user, "screen", match.paper, f)
    elif action == "toggle":
        f = item(Feed)
        f.enabled = not f.enabled
        f.save(update_fields=["enabled"])
    elif action == "sync":
        enqueue(user, "sync", feed=item(Feed))
    elif action == "retry":
        j = item(Job)
        return control(
            user,
            dict(
                id=j.pk,
                scope="download" if j.kind == "download" else "background",
                op="retry",
            ),
        )
    else:
        raise ValueError("不支持此操作")
    return {}


@never_cache
@require_POST
def api(request, action):
    try:
        d = (
            request.POST
            if request.content_type == "multipart/form-data"
            else json.loads(request.body)
        )
        return JsonResponse(action_for(request, d, action))
    except PermissionError:
        return JsonResponse({"error": "请重新登录"}, status=401)
    except (ObjectDoesNotExist, IntegrityError):
        message = "记录不存在、已经重复或不可访问"
    except ValidationError:
        message = "请检查用户名或链接格式"
    except Exception as e:
        message = error_message(e)
    return JsonResponse({"error": message}, status=400)


@never_cache
def pdf(request, pk):
    if not request.user.is_authenticated:
        raise Http404
    p = Paper.objects.filter(owner=request.user, id=pk, trashed_at=None).first()
    if not p or not p.file or not p.file.storage.exists(p.file.name):
        raise Http404
    Paper.objects.filter(pk=pk).update(opened=timezone.now())
    return FileResponse(
        p.file.open(), content_type="application/pdf", filename=p.title[:140] + ".pdf"
    )


@ensure_csrf_cookie
@never_cache
def index(request):
    return FileResponse(
        (settings.BASE / "dist/index.html").open("rb"), content_type="text/html"
    )


urlpatterns = [
    path("", index),
    path("api/<str:action>", api),
    path("pdf/<int:pk>", pdf),
]
