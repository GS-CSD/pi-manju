import {useEffect, useState, type DragEvent, type ReactNode} from "react";
import {FileUp} from "lucide-react";
import "./chatScriptDropZone.css";

type Props = {
  open: boolean;
  blocked: boolean;
  onFile(file: File): void;
  onError(message: string): void;
  children: ReactNode;
};

export function ChatScriptDropZone({open, blocked, onFile, onError, children}: Props) {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) return;
    const reset = () => setDragging(false);
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
      window.removeEventListener("blur", reset);
    };
  }, [dragging]);
  useEffect(() => { if (!open) setDragging(false); }, [open]);

  // File names are protected until drop. Leave ordinary text drags in the editor alone.
  function accept(event: DragEvent<HTMLElement>) {
    const data = event.dataTransfer;
    if (!event.currentTarget.contains(event.target as Node) ||
        !(data.types?.includes("Files") || data.files?.length)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  function over(event: DragEvent<HTMLElement>) {
    if (!accept(event)) return;
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }
  function drop(event: DragEvent<HTMLElement>) {
    setDragging(false);
    if (!accept(event)) return;
    if (blocked) return onError("请先处理当前任务或待审阅方案，再导入剧本。");
    const files = event.dataTransfer.files;
    if (files?.length !== 1) return onError("每次请拖入一份 Markdown 或 TXT 剧本。");
    onFile(files[0]);
  }

  return <aside aria-label="Studio chat workspace" className="studio-chat-panel" hidden={!open}
    onKeyDownCapture={event => {
      if (!(event.target instanceof HTMLTextAreaElement) || !event.target.closest(".studio-chat-composer")) return;
      // IME confirmation and cancellation belong to the editor, not the command line.
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
        if (event.key === "Enter" || event.key === "Escape") event.stopPropagation();
        return;
      }
      if (event.key === "Escape" && event.target.value.startsWith("/") && !event.currentTarget.querySelector(".studio-chat-commands")) {
        event.stopPropagation();
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
      const choices = event.currentTarget.querySelectorAll<HTMLButtonElement>(".studio-chat-commands button[data-choice]:enabled");
      const choice = choices[event.key === "ArrowDown" ? 0 : choices.length - 1];
      if (choice) {
        event.preventDefault();
        event.stopPropagation();
        choice.focus();
      }
    }}
    onDragEnterCapture={over} onDragOverCapture={over} onDropCapture={drop}
    onDragLeave={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDragging(false);
    }}>
    {children}
    {dragging && <div className="studio-script-drop-hint" role="status">
      <FileUp size={28} aria-hidden="true"/>
      <strong>{blocked ? "暂时无法上传" : "松开上传剧本"}</strong>
      <span>{blocked ? "请先处理当前任务或待审阅方案" : "Markdown 或 TXT · 单个文件不超过 1 MB"}</span>
    </div>}
  </aside>;
}
