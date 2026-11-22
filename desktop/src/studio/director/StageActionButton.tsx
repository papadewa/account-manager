import React from "react";
import { Loader2, Wand2 } from "lucide-react";

interface StageActionButtonProps {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  /**
   * When set the button is disabled and this text explains why. The same text is
   * used as the tooltip so the reason is visible without clicking.
   */
  blockedReason?: string | null;
  onClick: () => void;
}

/**
 * "Ask the LLM to redo only this stage" button, styled as v4's tiny brass
 * action so the stage head keeps exactly one primary action.
 *
 * It stays disabled outside a browser-LLM session: a local-rules stage call
 * would replace the user's own writing with generic generated text.
 */
export const StageActionButton: React.FC<StageActionButtonProps> = ({
  label,
  busyLabel,
  busy = false,
  blockedReason,
  onClick,
}) => {
  const disabled = busy || Boolean(blockedReason);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={blockedReason || label}
      className="v4-btn-tiny"
    >
      {busy ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />}
      <span>{busy ? busyLabel || "Menyusun..." : label}</span>
    </button>
  );
};
