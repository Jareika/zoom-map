import { Modal, Setting } from "obsidian";
import type { App } from "obsidian";

export interface SecondScreenLayerItem {
  id: string;
  name: string;
  active: boolean;
  visible: boolean;
}

export interface SecondScreenLayersModalInput {
  markerLayers: SecondScreenLayerItem[];
  drawLayers: SecondScreenLayerItem[];
  textLayers: SecondScreenLayerItem[];
  showGrids: boolean;
}

export type SecondScreenLayersModalResult =
  | {
      action: "save";
      markerLayerIds: string[];
			markerRevealLayerIds: string[];
      drawLayerIds: string[];
      textLayerIds: string[];
	  showGrids: boolean;
    }
  | { action: "cancel" };

type DoneCb = (res: SecondScreenLayersModalResult) => void;

export class SecondScreenLayersModal extends Modal {
  private input: SecondScreenLayersModalInput;
  private onDone: DoneCb;
  private showGrids = true;

  constructor(app: App, input: SecondScreenLayersModalInput, onDone: DoneCb) {
    super(app);
    this.input = input;
    this.onDone = onDone;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
	
    this.showGrids = !!this.input.showGrids;

    contentEl.createEl("h2", { text: "Second screen layers" });
    contentEl.createDiv({
      text: "Choose which layers should be visible when the map is sent to the second screen.",
    });

    this.renderMarkerLayerSection(contentEl);
    this.renderSection(contentEl, "Draw layers", this.input.drawLayers);
    this.renderSection(contentEl, "Text layers", this.input.textLayers);
	
    contentEl.createEl("h3", { text: "Grids" });
    new Setting(contentEl)
      .setName("Show grids on second screen")
      .setDesc("Includes grid overlays in the player screen note.")
      .addToggle((tg) => {
        tg.setValue(this.showGrids).onChange((on) => (this.showGrids = on));
      });

    const footer = contentEl.createDiv({ cls: "zoommap-modal-footer" });
    const save = footer.createEl("button", { text: "Save" });
    const cancel = footer.createEl("button", { text: "Cancel" });

    save.onclick = () => {
      this.close();
      this.onDone({
        action: "save",
        markerLayerIds: this.input.markerLayers
          .filter((x) => x.active)
          .map((x) => x.id),
        markerRevealLayerIds: this.input.markerLayers
          .filter((x) => x.active && x.visible)
          .map((x) => x.id),
        drawLayerIds: this.input.drawLayers
          .filter((x) => x.active)
          .map((x) => x.id),
        textLayerIds: this.input.textLayers
          .filter((x) => x.active)
          .map((x) => x.id),
				showGrids: this.showGrids,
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

  private renderSection(
    parent: HTMLElement,
    title: string,
    items: SecondScreenLayerItem[],
  ): void {
    parent.createEl("h3", { text: title });

    const actions = parent.createDiv({ cls: "zoommap-modal-footer" });

    const selectAll = actions.createEl("button", { text: "All" });
    const selectNone = actions.createEl("button", { text: "None" });

    const list = parent.createDiv();

    const rerender = () => {
      list.empty();

      if (items.length === 0) {
        list.createDiv({ text: "None." }).addClass("zoommap-muted");
        return;
      }

      for (const item of items) {
        const row = list.createDiv({ cls: "zoommap-collection-base-row" });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = item.active;
        cb.onchange = () => {
          item.active = cb.checked;
        };

        row.createSpan({ text: item.name || "(unnamed)" });
      }
    };

    selectAll.onclick = () => {
      items.forEach((x) => (x.active = true));
      rerender();
    };

    selectNone.onclick = () => {
      items.forEach((x) => (x.active = false));
      rerender();
    };

    rerender();
  }

  private renderMarkerLayerSection(parent: HTMLElement): void {
    parent.createEl("h3", { text: "Marker layers" });
    parent.createDiv({
      text:
        "Active includes the layer on the player screen. Visible reveals all markers in that layer immediately; otherwise markers must be revealed individually.",
      cls: "zoommap-muted",
    });

    const actions = parent.createDiv({ cls: "zoommap-modal-footer" });
    const allActive = actions.createEl("button", { text: "Activate all" });
    const noneActive = actions.createEl("button", { text: "Deactivate all" });
    const allVisible = actions.createEl("button", { text: "Reveal all" });
    const noneVisible = actions.createEl("button", { text: "Hide all" });

    const list = parent.createDiv({
      cls: "zoommap-second-screen-marker-layers",
    });

    const rerender = () => {
      list.empty();

      const header = list.createDiv({
        cls: "zoommap-second-screen-marker-layers__header",
      });
      header.createSpan({ text: "Marker layer" });
      header.createSpan({ text: "Active" });
      header.createSpan({ text: "Visible" });

      for (const item of this.input.markerLayers) {
        const row = list.createDiv({
          cls: "zoommap-second-screen-marker-layers__row",
        });

        row.createSpan({ text: item.name || "(unnamed)" });

        const active = row.createEl("input", { type: "checkbox" });
        active.checked = item.active;
        active.setAttr("aria-label", `Show ${item.name} on player screen`);
        active.onchange = () => {
          item.active = active.checked;
          if (!item.active) item.visible = false;
          rerender();
        };

        const visible = row.createEl("input", { type: "checkbox" });
        visible.checked = item.active && item.visible;
        visible.disabled = !item.active;
        visible.setAttr("aria-label", `Reveal all markers from ${item.name}`);
        visible.onchange = () => {
          item.visible = visible.checked;
        };
      }
    };

    allActive.onclick = () => {
      this.input.markerLayers.forEach((item) => {
        item.active = true;
      });
      rerender();
    };

    noneActive.onclick = () => {
      this.input.markerLayers.forEach((item) => {
        item.active = false;
        item.visible = false;
      });
      rerender();
    };

    allVisible.onclick = () => {
      this.input.markerLayers.forEach((item) => {
        item.active = true;
        item.visible = true;
      });
      rerender();
    };

    noneVisible.onclick = () => {
      this.input.markerLayers.forEach((item) => {
        item.visible = false;
      });
      rerender();
    };

    rerender();
  }
}