/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui";
import { Show } from "solid-js";
import {
  PAYBACK_BADGE_TEXT,
  PAYBACK_BORDER_COLOR,
  computePayback,
  isCpbEnabled,
  isPaybackComplete,
  paybackColor,
} from "./compact-maturity.ts";
import type {
  PaybackMessage,
  PaybackModel,
  PaybackPrices,
} from "./compact-maturity.ts";

/** Fixed text color: black keeps at least 8:1 contrast across the whole gray→green ramp. */
const BADGE_TEXT_COLOR = "#000000";

type ModelCostRow = {
  readonly tier?: { readonly type: "context"; readonly size: number };
  readonly input: number;
  readonly cache: { readonly read: number };
};

type ModelRow = {
  readonly providerID: string;
  readonly modelID: string;
  readonly cost: readonly ModelCostRow[];
};

/** Only the host data this plugin reads; the full TUI context type is not a runtime dependency here. */
type TuiData = {
  readonly location: {
    readonly model: {
      list(): readonly ModelRow[] | undefined;
      sync(): Promise<void>;
    };
  };
  readonly session: {
    get(sessionID: string): { readonly parentID?: string } | undefined;
    readonly message: { list(sessionID: string): readonly PaybackMessage[] };
  };
};

/**
 * Pick the price row for a model at a prompt size: the largest context tier that
 * fits, otherwise the row without a tier. Returns undefined when the catalog has
 * no usable row, so the badge hides instead of guessing.
 */
function pricesFor(
  models: readonly ModelRow[],
  model: PaybackModel,
  promptTokens: number,
): PaybackPrices | undefined {
  const row = models.find(
    (item) =>
      item.providerID === model.providerID && item.modelID === model.id,
  );
  if (row === undefined) return undefined;

  let selected: ModelCostRow | undefined;
  for (const cost of row.cost) {
    if (cost.tier !== undefined && cost.tier.size <= promptTokens) {
      if (
        selected === undefined ||
        selected.tier === undefined ||
        cost.tier.size > selected.tier.size
      ) {
        selected = cost;
      }
    } else if (selected === undefined && cost.tier === undefined) {
      selected = cost;
    }
  }
  if (selected === undefined) return undefined;

  return { input: selected.input, cacheRead: selected.cache.read };
}

/**
 * Append the compaction payback badge to the prompt footer.
 *
 * The badge answers "did the last waypoint compaction pay for itself?": its
 * background runs from gray to green as the smaller prompt repays the cost of
 * rebuilding the cache. It shows only in the main session, only after a waypoint
 * compaction, and only while the model's prices are known.
 *
 * The badge is off by default: without `options.cpb: true` this plugin registers
 * nothing, so the footer keeps no slot and no payback is computed.
 */
export default Plugin.define({
  id: "opencode-waypoint",
  setup(context) {
    if (!isCpbEnabled(context.options)) return;

    const data = context.data as unknown as TuiData;
    // The catalog is loaded asynchronously; the render reads it reactively and hides while it is empty.
    void data.location.model.sync().catch(() => {});

    return context.ui.slot({
      append: "prompt.footer",
      render: (props) => {
        // A plain function, read inside JSX, keeps `props` reactive; destructuring would freeze it.
        const progress = () => {
          const sessionID = props.sessionID;
          if (!sessionID) return undefined;

          const session = data.session.get(sessionID);
          if (session?.parentID !== undefined && session.parentID.length > 0) {
            return undefined;
          }

          const models = data.location.model.list() ?? [];
          return computePayback(
            data.session.message.list(sessionID),
            (model, prompt) => pricesFor(models, model, prompt),
          );
        };

        const badge = () => (
          <text
            fg={BADGE_TEXT_COLOR}
            bg={paybackColor(progress() ?? 0)}
          >{` ${PAYBACK_BADGE_TEXT} `}</text>
        );

        return (
          <Show when={progress() !== undefined}>
            <Show when={isPaybackComplete(progress())} fallback={badge()}>
              {/* Only the two vertical sides, so the footer stays one row tall. */}
              <box
                border={["left", "right"]}
                borderStyle="single"
                borderColor={PAYBACK_BORDER_COLOR}
                flexDirection="row"
              >
                {badge()}
              </box>
            </Show>
          </Show>
        );
      },
    });
  },
});
