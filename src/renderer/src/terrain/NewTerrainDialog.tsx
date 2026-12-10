/**
 * "New terrain": pick a starting point (rolling hills, island, river
 * valley, mountains, flat), see it, and create it already painted and
 * planted, as a base to sculpt further. Size, height and seed are the
 * only choices; everything else has good defaults and can be changed later.
 */
import { motionRef } from '@/components/ui'
import { useEffect, useMemo, useState } from "react";
import { Dices } from "lucide-react";
import { create } from "zustand";
import {
  generateTerrain,
  reliefGrowth,
  START_INFO,
  TERRAIN_STARTS,
  type TerrainStart,
} from "@shared/terrain/generate";
import { renderTerrainMap } from "@shared/terrain/maps";
import {
  Button,
  Dialog,
  DialogContent,
  Field,
  IconButton,
  NumberField,
  Select,
  Slider,
  toast,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { CancelledError, createTerrain, useTerrainJob } from "./actions";
import { layerColors } from "./map-image";

interface DialogState {
  open: boolean;
  show(): void;
  hide(): void;
}

export const useNewTerrainDialog = create<DialogState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/** Opens the "New terrain" dialog. */
export function newTerrain(): void {
  useNewTerrainDialog.getState().show();
}

const SIZES = [
  { value: "256", label: "Small, 256 m" },
  { value: "512", label: "Medium, 512 m" },
  { value: "1024", label: "Large, 1 km" },
  { value: "2048", label: "Huge, 2 km (takes a moment)" },
  { value: "4096", label: "Vast, 4 km at 2 m detail (takes a while)" },
];

function preview(start: TerrainStart, seed: number, relief: number): string {
  const { doc, data } = generateTerrain({
    start,
    seed,
    size: 512,
    resolution: 64,
    relief: START_INFO[start].relief * relief,
    scatter: false,
  });
  const map = renderTerrainMap(data, doc, {
    kind: "paint",
    size: 96,
    layerColors: layerColors({
      path: "",
      doc,
      data,
      files: new Set(),
      encoded: new Map(),
      problems: [],
    }),
  });
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  canvas
    .getContext("2d")!
    .putImageData(
      new ImageData(new Uint8ClampedArray(map.data), map.width, map.height),
      0,
      0,
    );
  return canvas.toDataURL();
}

export function NewTerrainDialog() {
  const open = useNewTerrainDialog((s) => s.open);
  const hide = useNewTerrainDialog((s) => s.hide);
  const [start, setStart] = useState<TerrainStart>("hills");
  const [seed, setSeed] = useState(() => 1 + Math.floor(Math.random() * 9999));
  const [size, setSize] = useState("512");
  const [relief, setRelief] = useState(1);
  const [busy, setBusy] = useState(false);
  const [previews, setPreviews] = useState<
    Partial<Record<TerrainStart, string>>
  >({});

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // One preview per frame keeps the dialog responsive.
    const queue = [...TERRAIN_STARTS];
    const next = () => {
      const item = queue.shift();
      if (!item || cancelled) return;
      const url = preview(item, seed, relief);
      setPreviews((p) => ({ ...p, [item]: url }));
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
    return () => {
      cancelled = true;
    };
  }, [open, seed, relief]);

  const meters = Number(size);
  const height = useMemo(
    () =>
      Math.round(
        START_INFO[start].relief *
          relief *
          reliefGrowth(meters),
      ),
    [start, relief, meters],
  );

  const job = useTerrainJob((s) => s.job);

  const make = async () => {
    setBusy(true);
    try {
      await createTerrain({
        start,
        seed,
        size: meters,
        resolution: meters > 2048 ? 2048 : undefined,
        relief: start === "flat" ? 0 : height,
        name: START_INFO[start].label,
      });
      hide();
    } catch (error) {
      if (!(error instanceof CancelledError))
        toast.error("Could not make the terrain", {
          description: error instanceof Error ? error.message : String(error),
        });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!open && job ? <TerrainJobBar /> : null}
      <Dialog open={open} onOpenChange={(v) => !v && !busy && hide()}>
        <DialogContent
          title="New terrain"
          description="Pick a starting point. It comes painted and planted; sculpt and paint it from there."
          size="lg"
          footer={
            <>
              {busy && job ? (
                <div
                  className="mr-auto flex min-w-0 flex-1 items-center gap-2 text-xs text-fg-subtle"
                  data-testid="new-terrain-progress"
                >
                  <div
                    className="h-1.5 w-40 overflow-hidden rounded-full bg-app"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(job.fraction * 100)}
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-150"
                      style={{ width: `${Math.round(job.fraction * 100)}%` }}
                    />
                  </div>
                  <span className="truncate">{job.stage}…</span>
                </div>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => (busy ? job?.cancel() : hide())}
                data-testid="new-terrain-cancel"
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                onClick={() => void make()}
                data-testid="new-terrain-create"
              >
                Create terrain
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <div
              className="grid grid-cols-5 gap-2"
              role="radiogroup"
              aria-label="Starting point"
            >
              {TERRAIN_STARTS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={start === s}
                  data-testid={`new-terrain-${s}`}
                  onClick={() => setStart(s)}
                  className={cn(
                    "flex flex-col overflow-hidden rounded-lg border text-left transition-colors",
                    start === s
                      ? "border-accent bg-active"
                      : "border-line hover:border-line-strong",
                  )}
                >
                  <span className="aspect-square w-full bg-app">
                    {previews[s] ? (
                      <img
                        src={previews[s]}
                        alt=""
                        className="size-full object-cover"
                      />
                    ) : null}
                  </span>
                  <span className="px-2 pt-1.5 text-sm font-medium text-fg">
                    {START_INFO[s].label}
                  </span>
                  <span className="px-2 pb-2 text-xs leading-4 text-fg-subtle">
                    {START_INFO[s].description}
                  </span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 [--field-label-width:64px]">
              <Field label="Size">
                <Select value={size} onValueChange={setSize} options={SIZES} />
              </Field>
              <Field label="Variation">
                <div className="flex flex-1 items-center gap-1.5">
                  <NumberField
                    aria-label="Seed"
                    value={seed}
                    min={1}
                    max={999999}
                    step={1}
                    precision={0}
                    onChange={(v) => setSeed(Math.max(1, Math.round(v)))}
                    className="flex-1"
                  />
                  <IconButton
                    label="Another one"
                    icon={Dices}
                    onClick={() =>
                      setSeed(1 + Math.floor(Math.random() * 999999))
                    }
                  />
                </div>
              </Field>
              <Field label="Height">
                <div className="flex flex-1 items-center gap-2">
                  <Slider
                    aria-label="Height"
                    min={0.3}
                    max={2.5}
                    step={0.05}
                    value={relief}
                    onChange={setRelief}
                    disabled={start === "flat"}
                    className="flex-1"
                  />
                  <span className="w-14 text-right font-mono text-xs text-fg-subtle tabular-nums">
                    {start === "flat" ? "0 m" : `${height} m`}
                  </span>
                </div>
              </Field>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Progress of a terrain being made outside the dialog (starting over, the agent), with a Cancel. */
function TerrainJobBar() {
  const job = useTerrainJob((s) => s.job);
  if (!job) return null;
  return (
    <div
      ref={motionRef} data-motion="rise" className="pointer-events-auto absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-line bg-panel/95 px-3 py-2 text-xs text-fg-muted shadow-lg"
      data-testid="terrain-job"
    >
      <span className="font-medium text-fg">{job.label}</span>
      <div
        className="h-1.5 w-40 overflow-hidden rounded-full bg-app"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(job.fraction * 100)}
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-150"
          style={{ width: `${Math.round(job.fraction * 100)}%` }}
        />
      </div>
      <span className="w-32 truncate">{job.stage}…</span>
      <Button variant="secondary" size="sm" onClick={job.cancel}>
        Cancel
      </Button>
    </div>
  );
}
