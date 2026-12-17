import type { ComponentCall } from "../../shared/protocol";
import { getSoundtrack } from "../animation/video";
import { api } from "../api";
import type { Editor } from "../editor";
import { confirmAction } from "../interface/dialog";
import { uploadFile } from "./publicFiles";

/** Audio files that browsers can play, by their extensions */
const AUDIO_FILE = /\.(aac|flac|m4a|mp3|oga|ogg|opus|wav|weba)$/i;

export function isAudioFile({ name, type }: File): boolean {
  return type.startsWith("audio/") || AUDIO_FILE.test(name);
}

/**
 * Sets the presentation's audio to a file, which is copied into its public folder, after asking
 * whether to replace the audio that it has already, if it does.
 */
export async function setAudioFile(editor: Editor, file: File): Promise<void> {
  const { edits, messages } = editor;
  const found = await findSoundtrackCall(editor);
  if (typeof found === "string") {
    messages.showNote(found);
    return;
  }
  const current = editor.session && getSoundtrack(editor.session.presentation);
  if (current) {
    const name = current.src.split("/").at(-1) || current.src;
    const isConfirmed = await confirmAction({
      title: "Replace the audio?",
      message: `This presentation already has audio: ${name}. Replace it with ${file.name}?`,
      action: "Replace",
    });
    if (!isConfirmed) {
      return;
    }
  }
  const upload = await uploadFile(editor, file);
  if (upload === null) {
    return;
  }
  await edits.run(async () => {
    // The presentation could have reloaded while the file was copied, which changes its calls
    const call = await findSoundtrackCall(editor);
    if (typeof call === "string") {
      messages.showNote(call);
      return;
    }
    const didSucceed = await edits.send(
      () => api.setSoundtrack({ site: call.site, name: file.name, upload }),
      { isCorrect: ({ presentation }) => getSoundtrack(presentation) !== null },
    );
    if (didSucceed) {
      messages.showNote(`${file.name} is now the presentation’s audio.`);
    }
  });
}

/**
 * Returns the call that creates the presentation, if its `soundtrack` can be set there, or what to
 * say about why it can't be.
 */
async function findSoundtrackCall({ session, source }: Editor): Promise<ComponentCall | string> {
  if (session === null) {
    return "The presentation hasn’t loaded, so its audio can’t be set.";
  }
  const [call] = await source.loadComponentCalls(
    (await source.loadSlideCalls(session.presentation)).slice(0, 1),
  );
  const option = call?.options.find(({ name }) => name === "soundtrack");
  if (call === undefined || option === undefined) {
    return "The presentation’s audio can’t be set here. Set its soundtrack option in the code.";
  }
  // Audio from a variable or a function of the presentation's own is changed there
  if (option.text !== null && !/^(null|undefined|[\w$.]*Soundtrack\s*\()/.test(option.text)) {
    return "The presentation’s audio is set by other code, so it can only be changed there.";
  }
  return call;
}
