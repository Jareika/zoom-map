import { Modal, Setting } from "obsidian";
import type { App } from "obsidian";
import type ZoomMapPlugin from "./main";
import type { DicePinFrame, DiceRollSpec } from "./markerStore";

export type DicePinModalValue = {
  frames: DicePinFrame[];
  render3d: boolean;
  scaleLikeSticker: boolean;
  placeAsHudPin: boolean;
};

export type DicePinModalResult =
  | { action: "save"; value: DicePinModalValue }
  | { action: "cancel" };

type DoneCb = (res: DicePinModalResult) => void;

const DEFAULT_DICE_SIDES = [4, 6, 8, 10, 12, 20, 100];

function clampInt(n: number, min: number, max: number): number {
  const v = Math.round(n);
  return Math.min(max, Math.max(min, v));
}

function normalizeRolls(value: DiceRollSpec[] | undefined): DiceRollSpec[] {
  const rolls = (value ?? [])
    .map((roll) => ({
      count: clampInt(Number(roll.count ?? 1), 1, 999),
      sides: clampInt(Number(roll.sides ?? 20), 2, 1000),
    }))
    .filter((roll) => roll.count > 0 && roll.sides > 0);

  return rolls.length ? rolls : [{ count: 1, sides: 20 }];
}

function cloneFrame(
  frame: Partial<DicePinFrame>,
  fallbackIconKey: string,
): DicePinFrame {
  return {
    iconKey: (frame.iconKey ?? "").trim() || fallbackIconKey,
    rolls: normalizeRolls(frame.rolls),
  };
}

function toFormula(rolls: DiceRollSpec[]): string {
  const parts = (rolls ?? [])
    .filter((r) => r && Number.isFinite(r.count) && Number.isFinite(r.sides) && r.count > 0 && r.sides > 0)
    .map((r) => `${Math.round(r.count)}d${Math.round(r.sides)}`);
  return parts.length ? parts.join(" + ") : "1d20";
}

export class DicePinModal extends Modal {
  private plugin: ZoomMapPlugin;
  private value: DicePinModalValue;
  private onDone: DoneCb;
	private readonly defaultIconKey: string;

  constructor(
    app: App,
    plugin: ZoomMapPlugin,
    initial: Partial<DicePinModalValue>,
    onDone: DoneCb,
		legacy?: { iconKey?: string; rolls?: DiceRollSpec[] },
  ) {
    super(app);
    this.plugin = plugin;
    this.onDone = onDone;

    const icons = this.plugin.settings.icons ?? [];
    this.defaultIconKey =
      (legacy?.iconKey ?? "").trim() ||
      this.plugin.settings.defaultIconKey ||
      (icons[0]?.key ?? "pinRed");
    const fallbackIconKey = this.defaultIconKey;

    const rawFrames = Array.isArray(initial.frames) && initial.frames.length
      ? initial.frames
      : [{
          iconKey: fallbackIconKey,
          rolls: legacy?.rolls ?? [{ count: 1, sides: 20 }],
        }];

    this.value = {
      frames: rawFrames.map((frame) => cloneFrame(frame, fallbackIconKey)),
      render3d: !!initial.render3d,
      scaleLikeSticker: !!initial.scaleLikeSticker,
      placeAsHudPin: !!initial.placeAsHudPin,
    };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Dice pin" });
		const defaultIconKey = this.defaultIconKey;

    new Setting(contentEl)
      .setName("Graphical roll (3d)")
      .setDesc("Uses dice roller’s dice view (if installed).")
      .addToggle((tg) => {
        tg.setValue(this.value.render3d);
        tg.onChange((on) => (this.value.render3d = on));
      });
	  
    new Setting(contentEl)
      .setName("Scale like sticker")
      .setDesc("Pin scales with the map (no inverse wrapper).")
      .addToggle((tg) => {
        tg.setValue(this.value.scaleLikeSticker);
        tg.onChange((on) => (this.value.scaleLikeSticker = on));
      });

    new Setting(contentEl)
      .setName("Place as hud pin")
      .setDesc("Places the pin in viewport space (stays fixed in the window).")
      .addToggle((tg) => {
        tg.setValue(this.value.placeAsHudPin);
        tg.onChange((on) => (this.value.placeAsHudPin = on));
      });

    const formulaRow = new Setting(contentEl).setName("Formula");
    const formulaEl = formulaRow.controlEl.createEl("code");
    contentEl.createEl("h3", { text: "Dice frames" });
    const framesWrap = contentEl.createDiv({
      cls: "zoommap-dice-list",
    });

    const render = () => {
      framesWrap.empty();

      formulaEl.setText(
        this.value.frames
          .map((frame, index) => `#${index + 1}: ${toFormula(frame.rolls)}`)
          .join("  •  "),
      );

      for (let frameIndex = 0; frameIndex < this.value.frames.length; frameIndex += 1) {
        const frame = this.value.frames[frameIndex];
        const block = framesWrap.createDiv({
          cls: "zoommap-dice-frame",
        });

        block.createEl("h4", {
          text: `Dice frame ${frameIndex + 1}`,
        });

        new Setting(block)
          .setName("Icon")
          .addDropdown((d) => {
            const sorted = [...(this.plugin.settings.icons ?? [])]
              .map((icon) => icon?.key ?? "")
              .filter((key) => key.trim().length > 0)
              .sort((a, b) =>
                a.localeCompare(b, undefined, {
                  sensitivity: "base",
                  numeric: true,
                }),
              );

            for (const key of sorted) d.addOption(key, key);
            d.setValue(frame.iconKey);
            d.onChange((value) => {
              frame.iconKey = value;
            });
          });

        const diceList = block.createDiv({
          cls: "zoommap-dice-list",
        });

        const renderDice = () => {
          diceList.empty();

          for (let rollIndex = 0; rollIndex < frame.rolls.length; rollIndex += 1) {
            const roll = frame.rolls[rollIndex];
            const row = diceList.createDiv({
              cls: "zoommap-dice-row",
            });

            const countEl = row.createEl("input", { type: "number" });
            countEl.value = String(roll.count);
            countEl.min = "1";
            countEl.max = "999";
            countEl.oninput = () => {
              roll.count = clampInt(Number(countEl.value), 1, 999);
              countEl.value = String(roll.count);
              render();
            };

            const sidesEl = row.createEl("select");
            for (const sides of DEFAULT_DICE_SIDES) {
              const option = sidesEl.createEl("option", {
                text: `d${sides}`,
              });
              option.value = String(sides);
            }

            if (!Array.from(sidesEl.options).some((option) => Number(option.value) === roll.sides)) {
              const option = sidesEl.createEl("option", {
                text: `d${roll.sides}`,
              });
              option.value = String(roll.sides);
            }

            sidesEl.value = String(roll.sides);
            sidesEl.onchange = () => {
              roll.sides = clampInt(Number(sidesEl.value), 2, 1000);
              render();
            };

            const deleteRoll = row.createEl("button", { text: "Delete" });
            deleteRoll.onclick = () => {
              frame.rolls.splice(rollIndex, 1);
              if (!frame.rolls.length) {
                frame.rolls.push({ count: 1, sides: 20 });
              }
              render();
            };
          }

          const addDie = diceList.createEl("button", { text: "Add die" });
          addDie.onclick = () => {
            frame.rolls.push({ count: 1, sides: 20 });
            render();
          };
        };

        renderDice();

        const deleteFrame = block.createEl("button", {
          text: "Delete dice frame",
        });
        deleteFrame.onclick = () => {
          if (this.value.frames.length <= 1) return;
          this.value.frames.splice(frameIndex, 1);
          render();
        };
      }

      const add = framesWrap.createEl("button", {
        text: "Add dice frame",
      });
      add.onclick = () => {
        const firstFrame = this.value.frames[0];
        this.value.frames.push({
          iconKey: firstFrame?.iconKey ?? defaultIconKey,
          rolls: [{ count: 1, sides: 20 }],
        });
        render();
      };
    };

    render();

    const footer = contentEl.createDiv({ cls: "zoommap-modal-footer" });
    const save = footer.createEl("button", { text: "Save" });
    const cancel = footer.createEl("button", { text: "Cancel" });

    save.onclick = () => {
      const frames = this.value.frames.map((frame) =>
        cloneFrame(frame, defaultIconKey),
      );

      this.close();
      this.onDone({
        action: "save",
        value: {
          frames: frames.length
            ? frames
            : [{ iconKey: defaultIconKey, rolls: [{ count: 1, sides: 20 }] }],
          render3d: !!this.value.render3d,
          scaleLikeSticker: !!this.value.scaleLikeSticker,
          placeAsHudPin: !!this.value.placeAsHudPin,
        },
      });
    };

    cancel.onclick = () => {
      this.close();
      this.onDone({ action: "cancel" });
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}