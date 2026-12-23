import type { AgentEvent, AgentInfo, AgentRequest, Attachment } from "../../shared/protocol";
import { combineAgentSettings } from "../../shared/settings";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getSlideSummary, SlideSummary } from "../session/slideChanges";
import { drawSlide } from "../session/slideImages";
import { Composer, getChoices } from "./Composer";
import {
  Conversation,
  Conversations,
  forgetOldChanges,
  getSavedConversation,
  getTitle,
} from "./Conversations";
import { Turn } from "./Turn";
import { describeView, summarizeView } from "./describeView";
import { getSlideImage, getThumbnail } from "./pictures";

/** How wide pictures of slides that agents ask for are, in pixels */
const AGENT_PICTURE_WIDTH = 1280;
type AgentResult = Extract<AgentEvent, { type: "finish" }>;
type AgentContext = Pick<AgentRequest, "attachments" | "image" | "view">;

const MAX_TITLE_LENGTH = 80;

/** Asks agents for changes. */
export class AgentController {
  /** Whether an agent is changing the code, when nothing else should */
  isRunning = false;
  /** Whether the page is closing, which stops the agent that's running */
  private isLeaving = false;
  all: AgentInfo[] = [];
  /** The last thing that an agent changed, as long as nothing else has changed since */
  private undoableTurn: Turn | null = null;
  /** Starts conversations, over the slide */
  readonly composer = this.createComposer(false);
  /** Continues the conversation that's open */
  readonly replyComposer = this.createComposer(true);
  /** The composer that pointing to part of the slide was started from */
  pointingComposer: Composer = this.composer;
  /** Where to write a message that starts a conversation */
  readonly composerSlot = createElement("div", { className: "composer-slot" }, [
    this.composer.element,
  ]);
  readonly conversations = new Conversations({
    onOpen: () => this.updateComposer(),
    onUndo: (conversation, turn) => void this.undoTurn(conversation, turn),
    onBringBack: (conversation, turn) => void this.bringBack(conversation, turn),
    onDelete: ({ id }) => void api.deleteConversation({ id }).catch(console.warn),
    onNew: () => this.toggleComposer(true),
  });

  constructor(private readonly editor: Editor) {
    this.conversations.composerSlot.append(this.replyComposer.element);
    // Closing the page stops the agent, so the browser asks first
    window.addEventListener("beforeunload", (event) => {
      if (this.isRunning) {
        event.preventDefault();
      }
    });
    window.addEventListener("pagehide", () => (this.isLeaving = true));
  }

  /** Starts a new conversation's message, for the person to finish. */
  startPrompt(text: string): void {
    document
      .querySelectorAll<HTMLElement>(".menu:popover-open")
      .forEach((menu) => menu.hidePopover());
    this.toggleComposer(true);
    this.composer.setText(text);
  }

  /** Shows the box to start a conversation and types in it, or hides it. */
  toggleComposer(isShown = !this.editor.settings.current.showComposer): void {
    if (this.current === undefined) {
      this.editor.messages.showNote(
        this.problem,
        createElement("button", { onclick: () => void this.editor.settings.open() }, ["Settings"]),
      );
      return;
    }
    // The box can only be focused once it's showing
    const shown =
      isShown !== this.editor.settings.current.showComposer
        ? this.editor.settings.save({ showComposer: isShown })
        : Promise.resolve();
    if (isShown) {
      void shown.then(() => this.composer.focus());
    }
  }

  /** Whether an agent is making changes, which explains that it is if so. */
  isLocked(): boolean {
    if (this.isRunning) {
      this.editor.messages.showNote("Wait for the change that’s being made, or stop it first.");
    }
    return this.isRunning;
  }

  private setRunning(isAgentRunning: boolean): void {
    this.isRunning = isAgentRunning;
    // Moving between slides and builds still works
    this.editor.propertiesPanel.setLocked(isAgentRunning);
    this.editor.overlay.element.inert = isAgentRunning;
    document.body.classList.toggle("agent-running", isAgentRunning);
    this.updateComposer();
  }

  async load(): Promise<void> {
    try {
      this.all = await api.getAgents();
    } catch (error) {
      console.warn(error);
    }
    this.updateComposer();
    // Settings that are open show the agents as they are now, without losing what's being typed
    const { dialog } = this.editor.settings;
    if (dialog.element.open) {
      dialog.update({ keepsTyping: true });
    }
    if (this.all.length > 0) {
      try {
        this.conversations.restore(await api.getConversations(), this.all);
      } catch (error) {
        console.warn(error);
      }
    }
  }

  private saveConversation(conversation: Conversation): void {
    this.conversations.change(conversation, () =>
      forgetOldChanges(conversation, this.editor.settings.current.keepChanges),
    );
    api
      .saveConversation({ conversation: getSavedConversation(conversation) })
      .catch((error: unknown) => console.warn(error));
  }

  /** The agent to start conversations with, if one is chosen and can be used. */
  get current(): AgentInfo | undefined {
    const agent = this.all.find(({ id }) => id === this.editor.settings.current.agent);
    return agent?.problem === null ? agent : undefined;
  }

  /** Why no agent can be used, if none can. */
  get problem(): string {
    const agent = this.all.find(({ id }) => id === this.editor.settings.current.agent);
    return agent?.problem ?? "Choose an AI agent in the settings to ask for changes.";
  }

  /** The conversation that the composer replies to, if it doesn't start one. */
  private get replyingTo(): Conversation | null {
    return this.editor.sidePanel.isShowing("prompts") ? this.conversations.current : null;
  }

  private createComposer(isReply: boolean): Composer {
    const composer: Composer = new Composer({
      onSend: (prompt, attachments) =>
        void this.sendPrompt(composer, isReply ? this.replyingTo : null, prompt, attachments),
      onPoint: () => {
        this.pointingComposer = composer;
        this.editor.pointing.setActive(!this.editor.pointing.isActive);
      },
      onClearArea: () => this.editor.pointing.setArea(null),
      onError: (message) => this.editor.messages.showNote(message),
      onStop: () => void api.stopAgent(),
      onChangeSettings: (changes) =>
        void this.editor.settings.saveForAgent(
          changes,
          isReply ? this.replyingTo?.agent.id : this.current?.id,
        ),
    });
    return composer;
  }

  /** Updates the box that starts conversations, and the one that replies to the open one. */
  updateComposer(): void {
    const reply = this.replyingTo;
    if (reply !== null) {
      reply.isUnread = false;
    }
    const isWorking = this.conversations.all.some(({ isRunning }) => isRunning);
    const hasUnread = this.conversations.all.some(({ isUnread }) => isUnread);
    this.editor.sidePanel.showPromptsState({
      isUnread: isWorking || hasUnread,
      // Conversations from before can still be read
      isShown: this.current !== undefined || this.conversations.all.length > 0,
    });

    const area =
      this.editor.pointing.area === null
        ? null
        : `Area on slide ${this.editor.pointing.area.slideIndex + 1}`;
    const update = (composer: Composer, agent: AgentInfo | undefined, isReply: boolean) => {
      composer.element.hidden = agent === undefined;
      if (agent !== undefined) {
        composer.update({
          agent,
          settings: combineAgentSettings(this.editor.settings.files, agent.id),
          sendKey: this.editor.settings.current.sendKey,
          isReply,
          isRunning: this.isRunning,
          // Replying to another conversation can't stop the one that's running
          canStop: !isReply || reply?.isRunning === true,
          area,
          isPointing: this.editor.pointing.isActive && this.pointingComposer === composer,
        });
      }
    };
    const replyAgent = this.all.find(({ id }) => id === reply?.agent.id);
    update(this.composer, this.current, false);
    update(this.replyComposer, replyAgent, true);
    this.composerSlot.hidden = !this.isComposerShown;
    this.editor.stage.layOut();
  }

  /** Whether the box to start a conversation is over the slide */
  get isComposerShown(): boolean {
    return this.editor.settings.current.showComposer && this.current !== undefined;
  }

  /** Continues a conversation, or starts one, about what's on the screen. */
  private sendPrompt(
    composer: Composer,
    reply: Conversation | null,
    prompt: string,
    attachments: Attachment[],
  ): Promise<void> {
    return this.editor.edits.run(async () => {
      const { messages, playback, pointing, position, session } = this.editor;
      const agent = this.current;
      // The prompt stays in the box until it's sent, in case the presentation doesn't load
      if (session === null || this.isLocked() || (reply === null && agent === undefined)) {
        return;
      }
      const conversation = reply ?? this.conversations.add(getTitle(prompt), agent!);
      playback.stop();
      messages.hideNote();
      messages.hideMessage();
      const area = pointing.area?.slideIndex === position.slideIndex ? pointing.area.bounds : null;
      const context: AgentContext = {
        view: await describeView(this.editor, conversation.news),
        image: getSlideImage(session, area),
        attachments,
      };
      const { length } = attachments;
      const place = [
        summarizeView(this.editor),
        area !== null && "an area",
        length > 0 && (length === 1 ? "1 image" : `${length} images`),
      ]
        .filter(Boolean)
        .join(" · ");
      pointing.setActive(false);
      pointing.setArea(null);
      composer.clear();
      // This takes a while, and moving between slides works in the meantime
      void this.sendToAgent(conversation, prompt, place, context);
    });
  }

  /** Sends a message to an agent, and then shows what's different. */
  private async sendToAgent(
    conversation: Conversation,
    prompt: string,
    place: string,
    context: AgentContext,
  ): Promise<void> {
    const { agent } = conversation;
    const before = this.editor.session?.presentation.slides.map(getSlideSummary) ?? [];
    const turn = this.conversations.createTurn(conversation, prompt, place);
    const beforeSlide = this.editor.position.slideIndex;
    turn.beforeImage = getThumbnail(this.editor.session, beforeSlide);
    turn.startStep("Starting");
    this.clearUndoableTurn();
    conversation.turns.at(-1)?.removeActions();
    conversation.isRunning = true;
    this.setRunning(true);
    this.conversations.addTurn(conversation, turn);
    // So that it's still there, marked as interrupted, if the page closes before it finishes
    this.saveConversation(conversation);
    if (this.conversations.current !== conversation) {
      this.conversations.open(conversation);
    }
    this.editor.sidePanel.showTab("prompts", true);

    const { effort, modelId: model } = getChoices(
      agent,
      combineAgentSettings(this.editor.settings.files, agent.id),
    );
    let result: AgentResult | null = null;
    let failure: string | null = null;
    try {
      const request: AgentRequest = {
        ...context,
        agent: agent.id,
        prompt,
        model,
        effort,
        conversation: conversation.reference,
        canEditSharedCode: this.editor.source.isEditingSharedCode,
      };
      conversation.news.clear();
      await api.runAgent(request, (event) => {
        this.conversations.change(conversation, () => {
          if (event.type === "conversation") {
            conversation.reference = event.conversation;
            this.saveConversation(conversation);
          } else if (event.type === "text") {
            turn.addText(event.text);
          } else if (event.type === "activity") {
            turn.startStep(event.text, event.detail ?? null);
          } else if (event.type === "picture") {
            void this.drawForAgent(event);
          } else {
            result = event;
          }
        });
      });
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    await this.finishAgent(conversation, turn, before, result, failure, beforeSlide);
  }

  /** Draws a slide that the agent asked to see, once the files that it saved have loaded. */
  private async drawForAgent({
    build,
    changedAt,
    id,
    slide,
  }: Extract<AgentEvent, { type: "picture" }>): Promise<void> {
    const { frame } = this.editor;
    let image: string | null = null;
    let error: string | null = null;
    try {
      if (frame.session === null || frame.loadStartedAt < changedAt) {
        await frame.waitForReload();
      }
      const { session } = frame;
      const problem =
        frame.getBuildError() ??
        (session === null ? (frame.loadError ?? "it didn’t say why") : null);
      const slides = session?.presentation.slides ?? [];
      const buildCount = slides[slide - 1]?.animations.length ?? 0;
      if (problem !== null || session === null) {
        error = `The presentation doesn’t load: ${problem}`;
      } else if (slide < 1 || slide > slides.length) {
        error = `There are ${slides.length} slides, numbered from 1.`;
      } else if (build !== null && (build < 0 || build > buildCount)) {
        error = `Slide ${slide} has builds from 0, before any of them, to ${buildCount}.`;
      } else {
        const canvas = createElement("canvas");
        drawSlide(session, slide - 1, canvas, AGENT_PICTURE_WIDTH, build ?? buildCount);
        image = canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
      }
    } catch (drawError) {
      error = `The slide couldn’t be drawn: ${drawError instanceof Error ? drawError.message : String(drawError)}`;
    }
    await api.submitPicture({ id, image, error }).catch(console.warn);
  }

  private async finishAgent(
    conversation: Conversation,
    turn: Turn,
    before: SlideSummary[],
    result: AgentResult | null,
    failure: string | null,
    beforeSlide: number,
  ): Promise<void> {
    // The page can't show what happened, and the turn is already saved as interrupted
    if (this.isLeaving) {
      return;
    }
    const files = result?.files ?? [];
    const didLoad = files.length === 0 || (await this.editor.frame.waitForReload());
    conversation.isRunning = false;
    conversation.isUnread = !this.isOpen(conversation);
    this.setRunning(false);
    this.conversations.update();
    if (result !== null) {
      this.editor.history.show({ ...result.history, didChange: false });
    }
    if (files.length > 0) {
      this.onFilesChange(conversation);
      this.undoableTurn = turn;
    }
    turn.setChanges(result?.changes ?? []);
    turn.putBack = result?.putBack ?? [];

    const error =
      result === null ? (failure ?? `${conversation.agent.name} stopped.`) : result.error;
    if (!didLoad) {
      const reason =
        this.editor.frame.loadError ?? this.editor.frame.getBuildError() ?? "it didn’t say why";
      const fixButton = createElement(
        "button",
        {
          onclick: () => {
            // Only one agent changes the code at a time
            if (this.isLocked()) {
              return;
            }
            fixButton.disabled = true;
            void this.sendToAgent(
              conversation,
              `The presentation doesn’t load now: ${reason}`,
              "",
              {
                view: {
                  slide: "Nothing, since it doesn't load",
                  build: "",
                  selection: null,
                  news: [...conversation.news],
                  area: null,
                },
                image: null,
                attachments: [],
              },
            );
          },
        },
        ["Ask to fix it"],
      );
      this.conversations.change(conversation, () => {
        turn.showChanges();
        turn.setStatus(`The presentation doesn’t load any more: ${reason}`, fixButton);
      });
      this.saveConversation(conversation);
      return;
    }
    const names = files.map((file) => file.split("/").at(-1)).join(", ");
    const summary = files.length === 0 ? "No files changed." : `Changed ${names}.`;
    if (files.length > 0) {
      this.showChanges(before);
      // Shows the slide that changed, next to how it was if that's known
      const { slideIndex } = this.editor.position;
      turn.afterImage = getThumbnail(this.editor.session, slideIndex);
      if (
        slideIndex !== beforeSlide ||
        before.length !== this.editor.session?.presentation.slides.length
      ) {
        turn.beforeImage = null;
      }
    }
    this.conversations.change(conversation, () => {
      turn.showChanges();
      turn.setStatus([error, summary, ...(result?.notes ?? [])].filter(Boolean).join(" "));
    });
    this.saveConversation(conversation);
  }

  /** Puts back the files that a turn changed, as long as they haven't changed since. */
  private undoTurn(conversation: Conversation, turn: Turn): Promise<void> {
    return this.editor.edits.run(async () => {
      if (turn.isUndone || this.isLocked() || turn.changes.length === 0) {
        return;
      }
      const result = await this.editor.edits.save(async () => ({
        history: await api.revertChanges({ changes: turn.changes }),
      }));
      if (result === null || !result.history.didChange) {
        return;
      }
      turn.isUndone = true;
      this.conversations.change(conversation, () => {
        turn.showChanges();
        turn.setStatus("Undone.");
      });
      conversation.news.add(
        `The person undid what you changed after they said: “${shorten(turn.prompt, MAX_TITLE_LENGTH)}”`,
      );
      this.saveConversation(conversation);
    });
  }

  /** Makes changes to settings files again that were put back after a turn. */
  private bringBack(conversation: Conversation, turn: Turn): Promise<void> {
    return this.editor.edits.run(async () => {
      if (turn.putBack.length === 0 || this.isLocked()) {
        return;
      }
      const names = turn.putBack.map(({ file }) => file).join(", ");
      const changes = turn.putBack.map((change) => ({
        ...change,
        before: change.after,
        after: change.before,
      }));
      const result = await this.editor.edits.save(async () => ({
        history: await api.revertChanges({ changes }),
      }));
      if (result === null) {
        return;
      }
      turn.putBack = [];
      this.conversations.change(conversation, () => turn.setStatus(`Brought back ${names}.`));
      this.saveConversation(conversation);
    });
  }

  private clearUndoableTurn(): void {
    this.undoableTurn?.removeActions();
    this.undoableTurn = null;
  }

  /** Keeps track of changes that conversations don't know about, besides one that made them. */
  onFilesChange(source?: Conversation): void {
    this.clearUndoableTurn();
    for (const conversation of this.conversations.all) {
      if (conversation !== source) {
        conversation.news.add(
          "Some of the presentation's files have changed since your last message, so read them again before you edit them.",
        );
      }
    }
  }

  private isOpen(conversation: Conversation): boolean {
    return (
      this.editor.sidePanel.isShowing("prompts") && this.conversations.current === conversation
    );
  }

  /** Goes to the first slide or build that's different, and plays it if it's animated. */
  private showChanges(before: SlideSummary[]): void {
    const { navigation, position, session, slide } = this.editor;
    if (session === null || slide === null || before.length === 0) {
      return;
    }
    const { slideIndex } = position;
    const { slides } = session.presentation;
    if (slides.length > before.length) {
      const newIndex = slides.findIndex(({ title }, index) => title !== before[index]?.title);
      navigation.show({ slideIndex: newIndex, buildIndex: 0 });
      return;
    }
    const oldBuilds = before[slideIndex]?.builds ?? [];
    const buildIndex = getSlideSummary(slide).builds.findIndex(
      (build, index) => build !== oldBuilds[index],
    );
    if (slides.length === before.length && buildIndex !== -1) {
      navigation.show({ slideIndex, buildIndex: buildIndex + 1 }, true);
    }
  }
}

function shorten(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}
