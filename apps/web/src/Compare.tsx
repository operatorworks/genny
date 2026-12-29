import { bones, imageUrl, type Batch } from "@genny/contracts";
import { useRef, useState } from "react";
export function Compare({
  batch,
  url,
  items,
}: {
  batch: Batch;
  url: string;
  items: Batch[];
}) {
  const board = batch.snapshot.inputs[0],
    mapped = batch.snapshot.draft.mapped;
  const options = items.flatMap((b) =>
    b.slots.flatMap((s) =>
      s.outputId && imageUrl(s.outputId) !== url
        ? [
            {
              value: imageUrl(s.outputId),
              title:
                b.snapshot.draft.freeText.slice(0, 40) +
                " · " +
                b.id.slice(0, 6) +
                " / " +
                (s.index + 1),
            },
          ]
        : [],
    ),
  );
  if (board?.kind === "board")
    options.unshift(
      { value: "overlay", title: "Pose overlay" },
      {
        value: "/api/v1/batches/" + batch.id + "/inputs/0/image",
        title: "Prepared frame",
      },
    );
  const [other, pick] = useState(""),
    [zoom, scale] = useState(1),
    [split, slide] = useState(50),
    [offset, pan] = useState([0, 0]);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const transform =
    "translate(" + offset[0] + "px," + offset[1] + "px) scale(" + zoom + ")";
  return (
    <>
      {!other ? (
        <img className="full" src={url} alt="Full result" />
      ) : (
        <div
          className="comparison"
          style={{
            aspectRatio:
              batch.snapshot.settings.width +
              "/" +
              batch.snapshot.settings.height,
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || drag.current) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              id: e.pointerId,
              x: e.clientX - offset[0],
              y: e.clientY - offset[1],
            };
          }}
          onLostPointerCapture={(e) => {
            if (e.pointerId === drag.current?.id) drag.current = null;
          }}
          onPointerMove={(e) => {
            if (
              e.pointerId === drag.current?.id &&
              e.currentTarget.hasPointerCapture(e.pointerId)
            )
              pan([e.clientX - drag.current.x, e.clientY - drag.current.y]);
          }}
        >
          <img
            alt="Full result"
            draggable={false}
            src={url}
            style={{ transform }}
          />
          <div style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
            {other === "overlay" && board?.kind === "board" && mapped ? (
              <svg
                viewBox={`0 0 ${batch.snapshot.settings.width} ${batch.snapshot.settings.height}`}
                style={{ transform }}
              >
                {mapped.scene.origin.kind === "photo" && (
                  <image
                    href={imageUrl(mapped.scene.origin.assetId)}
                    x={board.offsetX}
                    y={board.offsetY}
                    width={mapped.scene.width * board.scale}
                    height={mapped.scene.height * board.scale}
                  />
                )}
                {board.targets.map((t, i) => (
                  <g
                    key={t.figureId}
                    stroke={["#2aeeff", "#fdad26", "#c580ff"][i]}
                    strokeWidth="3"
                  >
                    {bones.map(([a, b]) => {
                      const p = t.points[a],
                        q = t.points[b];
                      return (
                        p &&
                        q && (
                          <line
                            key={a + "-" + b}
                            x1={p[0]}
                            y1={p[1]}
                            x2={q[0]}
                            y2={q[1]}
                          />
                        )
                      );
                    })}
                  </g>
                ))}
              </svg>
            ) : (
              <img
                alt="Comparison"
                src={other}
                draggable={false}
                style={{ transform }}
              />
            )}
          </div>
          <i style={{ left: split + "%" }} />
        </div>
      )}
      {options.length > 0 && (
        <label>
          Compare
          <select
            aria-label="Compare"
            value={other}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">Result only</option>
            {options.map((o) => (
              <option value={o.value} key={o.value}>
                {o.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {other && (
        <div className="row">
          <label>
            Split
            <input
              type="range"
              value={split}
              onChange={(e) => slide(+e.target.value)}
            />
          </label>
          <label>
            Zoom
            <input
              type="range"
              min={1}
              max={5}
              step=".1"
              value={zoom}
              onChange={(e) => scale(+e.target.value)}
            />
          </label>
          <button
            onClick={() => {
              pan([0, 0]);
              scale(1);
              slide(50);
            }}
          >
            Reset view
          </button>
        </div>
      )}
    </>
  );
}
