import { useEffect, useRef, useState } from "react";
import type { Generation } from "./useGeneration.js";
export function PoseReview({ generation: g }: { generation: Generation }) {
  const [url, set] = useState("");
  const png = g.prepared?.preview.mapped?.png;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!png) return;
    const src = URL.createObjectURL(
      new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], {
        type: "image/png",
      }),
    );
    set(src);
    box.current?.scrollIntoView({ block: "nearest" });
    return () => URL.revokeObjectURL(src);
  }, [png]);
  return (
    <div className="prompt-preview" ref={box}>
      <strong>Review prepared frame</strong>
      <small>
        Identity is approximate, especially where a face is turned away, covered
        or outside the shot.
      </small>
      {url && (
        <img style={{ width: "100%" }} alt="Prepared pose frame" src={url} />
      )}
      <p>{g.prepared?.preview.effectivePrompts[0]}</p>
      <label>
        <input
          type="checkbox"
          checked={g.approved}
          disabled={!url || g.blocked}
          onChange={(e) => g.approve(e.target.checked)}
        />{" "}
        Approve this frame and prompt
      </label>
    </div>
  );
}
