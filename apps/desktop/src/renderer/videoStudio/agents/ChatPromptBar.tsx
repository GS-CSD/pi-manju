import {useId, useLayoutEffect, useRef, useState} from "react";
import {ArrowDown} from "lucide-react";
import "./chatPromptBar.css";

// The transcript and composer are siblings, owned by the Studio workspace.
export function ChatPromptBar({prompt}: {prompt: string}) {
  const bar = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLElement | null>(null);
  const editor = useRef<HTMLTextAreaElement | null>(null);
  const hintId = useId();
  const [away, setAway] = useState(false);
  const [limit, setLimit] = useState(0);
  useLayoutEffect(() => {
    const panel = bar.current?.closest(".studio-chat-panel");
    const pane = panel?.querySelector<HTMLElement>(".studio-chat-messages");
    const input = panel?.querySelector<HTMLTextAreaElement>(".studio-chat-composer textarea");
    if (!pane || !input) return;
    transcript.current = pane;
    editor.current = input;
    pane.tabIndex = 0;
    pane.setAttribute("role", "region");
    input.setAttribute("aria-describedby", hintId);
    const track = () => setAway(pane.scrollHeight - pane.scrollTop - pane.clientHeight >= 36);
    track();
    pane.addEventListener("scroll", track, {passive:true});
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(track);
    resize?.observe(pane);
    return () => {
      pane.removeEventListener("scroll", track);
      resize?.disconnect();
      input.removeAttribute("aria-describedby");
      pane.removeAttribute("role");
      pane.removeAttribute("tabindex");
    };
  }, [hintId]);
  const longDraft = prompt.length >= 1000;
  useLayoutEffect(() => {
    const max = editor.current?.maxLength;
    if (longDraft && max && max !== limit) setLimit(max);
  });
  return <div className="studio-chat-prompt-bar" ref={bar}>
    <span id={hintId}>
      <span className="studio-chat-send-hint">Enter 发送 · Shift+Enter 换行</span>
      <span className="studio-chat-choice-hint">↑ ↓ 选择 · Enter 确认 · Esc 收起</span>
    </span>
    {limit > 0 && longDraft && <span className="studio-chat-count" data-full={prompt.length >= limit}>
      {prompt.length} / {limit}
    </span>}
    {away && <button type="button" onClick={() => {
      const pane = transcript.current;
      if (!pane) return;
      pane.scrollTop = pane.scrollHeight;
      pane.focus({preventScroll:true});
      setAway(false);
    }}><ArrowDown size={14} aria-hidden="true"/>回到最新</button>}
  </div>;
}
