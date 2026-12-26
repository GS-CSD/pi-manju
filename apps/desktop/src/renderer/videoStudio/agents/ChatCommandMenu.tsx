import {useState, type KeyboardEvent} from "react";
import {Check, Search, X} from "lucide-react";
import {studioChatCommands} from "../../../studioConversation";
import type {StudioConversation} from "../../../projectDatabase";
import {ChatPromptBar} from "./ChatPromptBar";
import "./chatCommandMenu.css";

type Props = {
  prompt: string;
  historyOpen: boolean;
  conversations: StudioConversation[];
  active: string;
  disabled: boolean;
  run(command: string): void;
  close(): void;
};

export function ChatCommandMenu(props: Props) {
  const {prompt, historyOpen} = props;
  const matching = /^\/[a-z]*$/i.test(prompt)
    ? studioChatCommands.filter(([name]) => ("/" + name).startsWith(prompt.toLowerCase())) : [];
  return <>
    {historyOpen || matching.length > 0 ? <CommandList key={historyOpen ? "history" : prompt} {...props} matching={matching}/> : null}
    <ChatPromptBar prompt={prompt} />
  </>;
}

function CommandList({historyOpen, conversations, active, disabled, run, close, matching}: Props & {
  matching: readonly (readonly [string, string])[];
}) {
  const [query, setQuery] = useState("");
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const results = conversations.map(({id, title}, index) => ({id, number: index + 1, title: title || (id ? "新对话" : "初始对话")}))
    .filter(item => item.title.toLowerCase().includes(query.trim().toLowerCase()));

  function focusPrompt(element: HTMLElement) {
    element.closest(".studio-chat-panel")?.querySelector<HTMLTextAreaElement>(".studio-chat-composer textarea")?.focus();
  }
  function dismiss(element: HTMLElement) {
    focusPrompt(element);
    if (historyOpen) close();
    else setDismissed(true);
  }
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      dismiss(event.currentTarget);
      return;
    }
    const input = event.target instanceof HTMLInputElement;
    if (input && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.querySelector<HTMLButtonElement>("button[data-choice]:enabled")?.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, button[data-choice]:enabled"));
    const index = options.indexOf(event.target as HTMLElement);
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    if (options[next]) options[next].focus();
    else focusPrompt(event.currentTarget);
  }
  return <section className="studio-chat-commands" aria-label={historyOpen ? "项目对话" : "对话命令"} onKeyDown={navigate}>
    {historyOpen ? <>
      <div className="studio-chat-search">
        <Search size={15} aria-hidden="true"/>
        <input autoFocus aria-label="搜索项目对话" placeholder="搜索对话标题" value={query} onChange={event => setQuery(event.target.value)}/>
        <button type="button" aria-label="收起项目对话" title="收起 (Esc)" onClick={event => dismiss(event.currentTarget)}><X size={15}/></button>
      </div>
      {!results.length && <p role="status">未找到匹配的对话，试试其他关键词。</p>}
      {results.map(({id, title, number}) =>
        <button key={id} type="button" data-choice title={title} aria-current={id === active} disabled={disabled}
          onClick={event => {focusPrompt(event.currentTarget); run("/switch " + number);}}>
          <code>{number}</code><span>{title}</span>{id === active && <Check size={14} aria-hidden="true"/>}
        </button>)}
    </> : matching.map(([name, label]) => <button key={name} type="button" data-choice title={label}
      onClick={event => {focusPrompt(event.currentTarget); run("/" + name);}}><code>/{name}</code><span>{label}</span></button>)}
  </section>;
}
