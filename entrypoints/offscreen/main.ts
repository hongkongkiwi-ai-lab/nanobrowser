import '@src/ui/browser-api';
// The offscreen document: it does the two things the worker cannot, turning text into a Blob and a URL for
// chrome.downloads (revoked when the worker says the download ended) and playing audio. It uses only the runtime API.
const urls = new Set<string>();
let playing: HTMLAudioElement | null = null;
let playingUrl: string | null = null;

function stopPlaying(): void {
  if (playing) {
    playing.onended = null;
    playing.onerror = null;
    playing.pause();
    playing = null;
  }
  if (playingUrl) {
    URL.revokeObjectURL(playingUrl);
    playingUrl = null;
  }
}

function base64Bytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.target !== 'offscreen') return;
  if (message.type === 'blob-url') {
    const url = URL.createObjectURL(new Blob([message.content as string], { type: message.mimeType as string }));
    urls.add(url);
    reply({ url });
  } else if (message.type === 'revoke') {
    URL.revokeObjectURL(message.url as string);
    urls.delete(message.url as string);
    reply({ held: urls.size });
  } else if (message.type === 'speak') {
    stopPlaying();
    const url = URL.createObjectURL(
      new Blob([base64Bytes(message.audio as string)], { type: message.mimeType as string }),
    );
    const audio = new Audio(url);
    playing = audio;
    playingUrl = url;
    const done = () => {
      if (playing === audio) stopPlaying();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(done);
    reply({ ok: true });
  } else if (message.type === 'stop-speaking') {
    stopPlaying();
    reply({ ok: true });
  }
});
