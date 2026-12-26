from django.contrib import admin
from ats_app.models import Job, ProcessRun, StageResult , UserProfile


class StageResultInline(admin.TabularInline):
    model = StageResult
    readonly_fields = ['stage', 'status', 'rating', 'notes', 'created_at', 'updated_at']
    extra = 0


class ProcessRunInline(admin.TabularInline):
    model = ProcessRun
    readonly_fields = ['status', 'retry_count', 'created_at']
    extra = 0


@admin.register(Job)
class JobAdmin(admin.ModelAdmin):
    list_display = ['title', 'created_at']
    search_fields = ['title', 'description']
    inlines = [ProcessRunInline]


@admin.register(ProcessRun)
class ProcessRunAdmin(admin.ModelAdmin):
    list_display = ['job', 'status', 'retry_count', 'created_at']
    list_filter = ['status']
    inlines = [StageResultInline]


@admin.register(StageResult)
class StageResultAdmin(admin.ModelAdmin):
    list_display = ['process_run', 'stage', 'status', 'rating', 'created_at']
    list_filter = ['stage', 'status']




@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = ('user', 'preferred_model', 'has_api_key', 'created_at', 'updated_at')
    search_fields = ('user__username', 'user__email', 'preferred_model')
    list_filter = ('preferred_model', 'created_at')
    # Never expose decrypted API keys in the admin change form.
    exclude = ('openrouter_api_key',)
    readonly_fields = ('has_api_key', 'created_at', 'updated_at')
    autocomplete_fields = ('user',)

    def has_api_key(self, obj):
        return bool(obj.openrouter_api_key)
    has_api_key.boolean = True
    has_api_key.short_description = 'Has API Key'


