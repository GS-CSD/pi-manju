import {studioChatCommands} from "../../../studioConversation";
import type {StudioConversation} from "../../../projectDatabase";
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

export function ChatCommandMenu({prompt, historyOpen, conversations, active, disabled, run, close}: Props) {
  const matching = /^\/[a-z]*$/i.test(prompt)
    ? studioChatCommands.filter(([name]) => ("/" + name).startsWith(prompt.toLowerCase())) : [];
  if (!historyOpen && !matching.length) return null;
  return <section className="studio-chat-commands" aria-label={historyOpen ? "项目对话" : "对话命令"}
    onKeyDown={event => { if (event.key === "Escape") close(); }}>
    {historyOpen ? <>
      <button type="button" onClick={close}>项目对话 <span>收起</span></button>
      {conversations.map(({id, title}, index) =>
        <button key={id} type="button" aria-current={id === active} disabled={disabled}
          onClick={() => run("/switch " + (index + 1))}>
          <code>{index + 1}</code><span>{title || (id ? "新对话" : "初始对话")}</span>
        </button>)}
    </> : matching.map(([name, label]) => <button key={name} type="button"
      onClick={() => run("/" + name)}><code>/{name}</code><span>{label}</span></button>)}
  </section>;
}
