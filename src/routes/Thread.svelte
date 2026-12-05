<script lang="ts">
    import type { ModeKind, Personality, ReasoningEffort, SandboxMode, Skill, SkillsListResponse } from "../lib/types";
    import { route } from "../router";
    import { socket } from "../lib/socket.svelte";
    import { threads } from "../lib/threads.svelte";
    import { messages } from "../lib/messages.svelte";
    import { models } from "../lib/models.svelte";
    import { theme } from "../lib/theme.svelte";
    import { codexTextInput } from "../lib/codex-input";
    import { DEFAULT_SERVICE_TIER } from "../lib/runtime-controls";
    import AppHeader from "../lib/components/AppHeader.svelte";
    import MessageBlock from "../lib/components/MessageBlock.svelte";
    import RequestDock from "../lib/components/RequestDock.svelte";
    import PlanCard from "../lib/components/PlanCard.svelte";
    import WorkingStatus from "../lib/components/WorkingStatus.svelte";
    import PromptInput from "../lib/components/PromptInput.svelte";

    const themeIcons = { system: "◐", light: "○", dark: "●" } as const;

    let model = $state("");
    let reasoningEffort = $state<ReasoningEffort>("medium");
    let serviceTier = $state(DEFAULT_SERVICE_TIER);
    let personality = $state<Personality>("default");
    let sandbox = $state<SandboxMode>("workspace-write");
    let mode = $state<ModeKind>("code");
    let modeUserOverride = false;
    let trackedPlanId: string | null = null;
    let container: HTMLDivElement | undefined;
    let sendError = $state<string | null>(null);
    let queuedMessage = $state<{ text: string } | null>(null);
    let availableSkills = $state<Skill[]>([]);

    const threadId = $derived(route.params.id);
    const cwd = $derived(threads.info(threadId ?? null)?.cwd);
    const turnActive = $derived(messages.turnStatus === "InProgress");
    const selectedModelOption = $derived(models.options.find((option) => option.value === model) ?? null);


    $effect(() => {
        if (threadId && socket.status === "connected" && threads.currentId !== threadId) {
            threads.open(threadId);
        }
    });

    $effect(() => {
        if (!threadId) return;
        const settings = threads.getSettings(threadId);
        model = settings.model;
        reasoningEffort = settings.reasoningEffort;
        serviceTier = settings.serviceTier;
        personality = settings.personality;
        sandbox = settings.sandbox;
        if (!modeUserOverride) {
            mode = settings.mode;
        }
    });

    $effect(() => {
        if (!threadId) return;
        threads.updateSettings(threadId, { model, reasoningEffort, serviceTier, personality, sandbox, mode });
    });

    $effect(() => {
        if (!selectedModelOption?.supportedReasoningEfforts?.length) return;
        if (selectedModelOption.supportedReasoningEfforts.includes(reasoningEffort)) return;

        const nextReasoning =
            selectedModelOption.defaultReasoningEffort &&
            selectedModelOption.supportedReasoningEfforts.includes(selectedModelOption.defaultReasoningEffort)
                ? selectedModelOption.defaultReasoningEffort
                : selectedModelOption.supportedReasoningEfforts[0];

        reasoningEffort = nextReasoning;
    });

    $effect(() => {
        if (!selectedModelOption) return;
        const supportedTiers = new Set(selectedModelOption?.serviceTiers?.map((tier) => tier.id) ?? []);
        if (serviceTier !== DEFAULT_SERVICE_TIER && !supportedTiers.has(serviceTier)) {
            serviceTier = DEFAULT_SERVICE_TIER;
        }
        if (!selectedModelOption.supportsPersonality && personality !== "default") {
            personality = "default";
        }
    });

    $effect(() => {
        if (messages.current.length && container) {
            container.scrollTop = container.scrollHeight;
        }
    });

    function handleSubmit(inputText: string) {
        if (!inputText || !threadId) return;
        sendError = null;

        const params: Record<string, unknown> = {
            threadId,
            input: [codexTextInput(inputText)],
        };

        if (model.trim()) {
            params.model = model.trim();
        }
        if (reasoningEffort) {
            params.effort = reasoningEffort;
        }
        params.serviceTier = serviceTier === DEFAULT_SERVICE_TIER ? null : serviceTier;
        if (selectedModelOption?.supportsPersonality && personality !== "default") {
            params.personality = personality;
        }
        if (sandbox) {
            const sandboxTypeMap: Record<SandboxMode, string> = {
                "read-only": "readOnly",
                "workspace-write": "workspaceWrite",
                "danger-full-access": "dangerFullAccess",
            };
            params.sandboxPolicy = { type: sandboxTypeMap[sandbox] };
        }

        const collaboration = collaborationMode();
        if (collaboration) {
            params.collaborationMode = collaboration;
        }

        messages.startTurn(threadId, inputText, params);
    }

    function collaborationMode() {
        return model.trim() ? threads.resolveCollaborationMode(mode, model.trim(), reasoningEffort) : undefined;
    }

    function handleQueue(inputText: string) {
        queuedMessage = { text: inputText };
    }

    function handleStop() {
        if (!threadId) return;
        messages.interrupt(threadId).catch((error) => {
            sendError = error instanceof Error ? error.message : "Failed to stop turn";
        });
    }

    function handlePlanApprove(messageId: string) {
        messages.approvePlan(messageId);
        modeUserOverride = true;
        mode = "code";
        handleSubmit("Approved. Proceed with implementation.");
    }

    const lastPlanId = $derived.by(() => {
        const msgs = messages.current;
        for (let i = msgs.length - 1; i >= 0; i--) {
            if (msgs[i].kind === "plan") return msgs[i].id;
        }
        return null;
    });

    // Auto-sync mode to "plan" when the thread has an active plan
    $effect(() => {
        if (!lastPlanId) return;
        // New plan arrived — reset user override
        if (lastPlanId !== trackedPlanId) {
            trackedPlanId = lastPlanId;
            modeUserOverride = false;
        }
        if (modeUserOverride) return;
        const msgs = messages.current;
        const planIdx = msgs.findIndex((m) => m.id === lastPlanId);
        // If nothing meaningful came after the plan, stay in plan mode
        const hasFollowUp = msgs.slice(planIdx + 1).some(
            (m) => m.role === "user" || (m.role === "assistant" && m.kind !== "reasoning")
        );
        if (!hasFollowUp) {
            mode = "plan";
        }
    });

    $effect(() => {
        if (socket.status === "connected" && cwd) {
            sendError = null;
            socket.request<SkillsListResponse>("skills/list", { cwds: [cwd] })
                .then(({ data }) => {
                    availableSkills = data.flatMap((entry) => entry.skills.filter((skill) => skill.enabled !== false));
                })
                .catch(() => {});
        }
    });

    // Handle queued follow-up: when turn completes, auto-send the queued message
    $effect(() => {
        if (!turnActive && queuedMessage && threadId) {
            const queued = queuedMessage;
            queuedMessage = null;
            handleSubmit(queued.text);
        }
    });

</script>

<div class="thread-page stack">
    <AppHeader
        status={socket.status}
        threadId={threadId}
        {sandbox}
        onSandboxChange={(v) => sandbox = v}
    >
        {#snippet actions()}
            {#if threadId}
                <button type="button" onclick={() => threads.fork(threadId)} title="Fork thread">Fork</button>
            {/if}
            <a href="/settings">Settings</a>
            <button type="button" onclick={() => theme.cycle()} title="Theme: {theme.current}">
                {themeIcons[theme.current]}
            </button>
        {/snippet}
    </AppHeader>

    <div class="transcript" bind:this={container}>
        {#if messages.current.length === 0}
            <div class="empty row">
                <span class="empty-prompt">&gt;</span>
                {#if messages.loadError}
                    <span class="empty-text">Couldn't load this thread: {messages.loadError}</span>
                    {#if threadId}
                        <button type="button" class="retry-btn" onclick={() => threads.open(threadId)}>Retry</button>
                    {/if}
                {:else}
                    <span class="empty-text">
                        {messages.isLoading ? "Loading…" : "No messages yet. Start a conversation."}
                    </span>
                {/if}
            </div>
        {:else}
            {#if messages.canLoadOlder && threadId}
                <button
                    type="button"
                    class="load-older"
                    disabled={messages.isLoadingOlder}
                    onclick={() => messages.loadOlder(threadId)}
                >
                    {messages.isLoadingOlder ? "Loading…" : "Load earlier"}
                </button>
            {/if}
            {#each messages.current as message (message.id)}
                {#if message.kind === "plan"}
                    <PlanCard
                        {message}
                        disabled={turnActive || !socket.isHealthy}
                        latest={message.id === lastPlanId}
                        onApprove={() => handlePlanApprove(message.id)}
                    />
                {:else}
                    <MessageBlock {message} />
                    {#if message.delivery && message.delivery.status !== "sending" && threadId}
                        <div class="send-failed row">
                            <span class="error-text">{message.delivery.status === "unconfirmed" ? "Delivery unconfirmed" : "Not sent"}: {message.delivery.error}</span>
                            {#if message.delivery.status === "unconfirmed"}
                                <button type="button" class="retry-btn" onclick={() => threads.open(threadId)}>Check delivery</button>
                            {:else}
                                <button type="button" class="retry-btn" onclick={() => messages.retrySend(threadId, message.id)}>Retry</button>
                            {/if}
                            <button type="button" class="retry-btn" onclick={() => messages.discardSend(threadId, message.id)}>Discard</button>
                        </div>
                    {/if}
                {/if}
            {/each}

            {#if turnActive && !messages.isReasoningStreaming}
                <WorkingStatus
                    detail={messages.planExplanation}
                    plan={messages.plan}
                    startTime={messages.activeTurnStartedAt ?? undefined}
                />
            {/if}
        {/if}

        {#if sendError || socket.status === "reconnecting" || (socket.status !== "connected" && socket.status !== "connecting" && socket.error)}
            <div class="connection-error row">
                <span class="error-icon row">!</span>
                <span class="error-text">
                    {#if sendError}
                        {sendError}
                    {:else if socket.status === "reconnecting"}
                        Reconnecting...
                    {:else}
                        {socket.error}
                    {/if}
                </span>
                {#if socket.status === "error" || socket.status === "disconnected"}
                    <button type="button" class="retry-btn" onclick={() => socket.reconnect()}>
                        Retry
                    </button>
                {/if}
            </div>
        {/if}
    </div>

    <RequestDock
        requests={messages.currentRequests}
        onApprove={(approvalId, forSession) => messages.approve(approvalId, forSession, collaborationMode())}
        onDecline={(approvalId) => messages.decline(approvalId, collaborationMode())}
        onCancel={(approvalId) => messages.cancel(approvalId)}
        onAnswer={(messageId, answers) => messages.respondToUserInput(messageId, answers, collaborationMode())}
    />

    <PromptInput
        {model}
        {reasoningEffort}
        {serviceTier}
        {personality}
        {mode}
        modelOptions={models.options}
        modelsLoading={models.status === "loading"}
        {turnActive}
        skills={availableSkills}
        {cwd}
        onStop={turnActive ? handleStop : undefined}
        onSubmit={handleSubmit}
        onSteer={threadId ? (text) => {
            messages.steer(threadId, text).catch((error) => {
                sendError = error instanceof Error ? error.message : "Failed to steer turn";
            });
        } : undefined}
        onQueue={handleQueue}
        onModelChange={(v) => model = v}
        onReasoningChange={(v) => reasoningEffort = v}
        onServiceTierChange={(v) => serviceTier = v}
        onPersonalityChange={(v) => personality = v}
        onModeChange={(v) => { modeUserOverride = true; mode = v; }}
    />
    {#if queuedMessage}
        <div class="queued-indicator">
            Queued: {queuedMessage.text.slice(0, 60)}{queuedMessage.text.length > 60 ? "..." : ""}
            <button type="button" class="cancel-queue" onclick={() => queuedMessage = null}>Cancel</button>
        </div>
    {/if}
</div>

<style>
    .thread-page {
        --stack-gap: 0;
        height: 100%;
        padding-bottom: env(safe-area-inset-bottom, 0px);
        background: var(--cli-bg);
    }

    /* Transcript */
    .transcript {
        flex: 1;
        overflow-y: auto;
        overflow-x: hidden;
        padding: var(--space-sm) 0;
    }

    .send-failed {
        --row-gap: var(--space-sm);
        padding: var(--space-xs) var(--space-md);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
    }

    .load-older {
        display: block;
        margin: 0 auto var(--space-sm);
        padding: var(--space-xs) var(--space-sm);
        background: transparent;
        border: 1px solid var(--cli-border);
        border-radius: var(--radius-sm);
        color: var(--cli-text-muted);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        cursor: pointer;
    }

    .load-older:hover:not(:disabled) {
        background: var(--cli-bg-hover);
        color: var(--cli-text);
    }

    .empty {
        --row-gap: var(--space-sm);
        padding: var(--space-xl) var(--space-md);
        font-family: var(--font-mono);
        font-size: var(--text-sm);
    }

    .empty-prompt {
        color: var(--cli-prefix-agent);
    }

    .empty-text {
        color: var(--cli-text-muted);
    }

    .connection-error {
        --row-gap: var(--space-sm);
        margin: var(--space-sm) var(--space-md);
        padding: var(--space-sm) var(--space-md);
        background: var(--cli-error-bg);
        border: 1px solid var(--cli-error);
        border-radius: var(--radius-md);
        font-family: var(--font-mono);
        font-size: var(--text-sm);
    }

    .error-icon {
        justify-content: center;
        width: 1.25rem;
        height: 1.25rem;
        background: var(--cli-error);
        color: white;
        border-radius: 50%;
        font-size: var(--text-xs);
        font-weight: bold;
        flex-shrink: 0;
        --row-gap: 0;
    }

    .error-text {
        color: var(--cli-error);
        flex: 1;
    }

    .retry-btn {
        padding: var(--space-xs) var(--space-sm);
        background: transparent;
        border: 1px solid var(--cli-error);
        border-radius: var(--radius-sm);
        color: var(--cli-error);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        cursor: pointer;
        transition: all var(--transition-fast);
    }

    .retry-btn:hover {
        background: var(--cli-error);
        color: white;
    }

    .queued-indicator {
        display: flex;
        align-items: center;
        gap: var(--space-sm);
        padding: var(--space-xs) var(--space-md);
        background: color-mix(in srgb, var(--cli-prefix-agent) 10%, var(--cli-bg));
        border-top: 1px solid var(--cli-border);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        color: var(--cli-text-muted);
    }

    .cancel-queue {
        margin-left: auto;
        padding: 2px var(--space-sm);
        background: transparent;
        border: 1px solid var(--cli-border);
        border-radius: var(--radius-sm);
        color: var(--cli-text-muted);
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        cursor: pointer;
    }

    .cancel-queue:hover {
        background: var(--cli-bg-hover);
        color: var(--cli-text);
    }

</style>
