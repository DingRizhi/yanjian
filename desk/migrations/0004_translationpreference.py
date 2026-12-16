from django.conf import settings
from django.db import migrations, models


def preserve_existing_bindings(apps, schema_editor):
    db = schema_editor.connection.alias
    Binding = apps.get_model("desk", "Binding")
    Preference = apps.get_model("desk", "TranslationPreference")
    owners = (
        Binding.objects.using(db)
        .filter(task__in=["title", "summary", "translation"])
        .values_list("owner_id", flat=True)
        .distinct()
    )
    Preference.objects.using(db).bulk_create(
        [Preference(owner_id=pk, mode="filtered") for pk in owners]
    )


class Migration(migrations.Migration):
    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("desk", "0003_job_fill_only_paper_venue"),
    ]
    operations = [
        migrations.CreateModel(
            name="TranslationPreference",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "mode",
                    models.CharField(
                        choices=[
                            ("off", "关闭"),
                            ("all", "检索后立即翻译"),
                            ("filtered", "筛选后翻译"),
                        ],
                        default="off",
                        max_length=12,
                    ),
                ),
                (
                    "owner",
                    models.OneToOneField(
                        on_delete=models.CASCADE, to=settings.AUTH_USER_MODEL
                    ),
                ),
            ],
        ),
        migrations.RunPython(preserve_existing_bindings, migrations.RunPython.noop),
    ]
