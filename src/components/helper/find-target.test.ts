import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findTarget, type Opened, openTowards } from "./find-target";

// Just enough of a document for the finder. The browser's own rules (what is
// rendered, what a click opens) are covered by tests/e2e/helper.spec.ts.

class FakeElement {
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  id = "";
  hidden = false;
  open = false;
  opened = 0;
  focused = 0;
  onClick = () => {};
  constructor(
    readonly tag: string,
    readonly attributes: Record<string, string> = {},
    ...children: FakeElement[]
  ) {
    this.id = attributes["id"] ?? "";
    this.children = children;
    for (const child of children) child.parentElement = this;
  }
  get all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all)];
  }
  contains(el: FakeElement) {
    return this.all.includes(el);
  }
  getClientRects() {
    for (const el of outward(this)) {
      if (el.hidden) return [];
      if (el.tag === "dialog" && !el.open) return [];
      const parent = el.parentElement;
      if (parent?.tag === "details" && !parent.open && el.tag !== "summary")
        return [];
    }
    return [{}];
  }
  querySelector() {
    return this.children.find((child) => child.tag === "summary") ?? null;
  }
  closest(selector: string) {
    const tags = selector.split(", ");
    return outward(this).find((el) => tags.includes(el.tag)) ?? null;
  }
  click() {
    this.opened += 1;
    this.onClick();
  }
  focus() {
    this.focused += 1;
  }
  showModal() {
    this.opened += 1;
    this.open = true;
  }
}
/** An element and all that is around it. */
function outward(el: FakeElement | null): FakeElement[] {
  return el ? [el, ...outward(el.parentElement)] : [];
}
class FakeDetails extends FakeElement {
  constructor(...children: FakeElement[]) {
    super("details", {}, ...children);
  }
}
class FakeDialog extends FakeElement {
  constructor(id: string, ...children: FakeElement[]) {
    super("dialog", { id }, ...children);
  }
}

const div = (...children: FakeElement[]) =>
  new FakeElement("div", {}, ...children);
const target = (id = "ngo.search") =>
  new FakeElement("a", { "data-guide": id });

function show(...children: FakeElement[]) {
  const root = div(...children);
  const matching = (selector: string) => {
    const wanted = [...selector.matchAll(/\[([\w-]+)="([^"]*)"\]/g)];
    return root.all.filter((el) =>
      wanted.every(([, name = "", value]) => el.attributes[name] === value)
    );
  };
  vi.stubGlobal("document", {
    querySelectorAll: matching,
    querySelector: (selector: string) => matching(selector)[0] ?? null,
    getElementById: (id: string) => root.all.find((el) => el.id === id) ?? null,
  });
}

/** As the pointer does: look, and open one thing at a time until found. */
function search() {
  const opened: Opened = new Map();
  for (let tries = 0; tries < 6; tries += 1) {
    const found = findTarget("ngo.search");
    if (found) return found.el as unknown as FakeElement;
    if (!openTowards("ngo.search", opened)) return null;
  }
  return null;
}

describe("finding the control to point at", () => {
  beforeEach(() => {
    vi.stubGlobal("HTMLDetailsElement", FakeDetails);
    vi.stubGlobal("HTMLDialogElement", FakeDialog);
    vi.stubGlobal("CSS", { escape: (text: string) => text });
    vi.stubGlobal("getComputedStyle", () => ({ visibility: "visible" }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("passes over the copy in a page Next has hidden", () => {
    const old = div(target());
    old.hidden = true;
    const current = target();
    show(old, div(current));
    expect(search()).toBe(current);
  });

  it("finds nothing, and opens nothing, when only a hidden page has it", () => {
    const menu = new FakeDialog("menu", target());
    const opener = new FakeElement("button", {
      command: "show-modal",
      commandfor: "menu",
    });
    const old = div(opener, menu);
    old.hidden = true;
    show(old, target("fees.open"));
    expect(search()).toBeNull();
    expect(menu.open).toBe(false);
  });

  it("opens a menu, and a section inside it, one after the other", () => {
    const link = target();
    const section = new FakeDetails(new FakeElement("summary"), link);
    const menu = new FakeDialog("menu", section);
    show(
      new FakeElement("button", { command: "show-modal", commandfor: "menu" }),
      menu
    );
    expect(search()).toBe(link);
    expect(menu.open).toBe(true);
    expect(section.open).toBe(true);
  });

  it("leaves a menu shut that this screen has no button for", () => {
    const menu = new FakeDialog("menu", target());
    const opener = new FakeElement("button", {
      command: "show-modal",
      commandfor: "menu",
    });
    opener.hidden = true;
    const beside = target();
    show(opener, menu, beside);
    expect(search()).toBe(beside);
    expect(menu.open).toBe(false);
  });

  it("presses the button of a panel that is folded on phones", () => {
    const link = target();
    const panel = new FakeElement("div", { id: "panel" }, link);
    panel.hidden = true;
    const button = new FakeElement("button", {
      "aria-expanded": "false",
      "aria-controls": "panel",
    });
    button.onClick = () => {
      panel.hidden = false;
      button.attributes["aria-expanded"] = "true";
    };
    show(button, panel);
    expect(search()).toBe(link);
    expect(button.opened).toBe(1);
  });

  it("doesn't open again what they closed", () => {
    const section = new FakeDetails(new FakeElement("summary"), target());
    show(section);
    const opened: Opened = new Map();
    expect(openTowards("ngo.search", opened)).toBe(true);
    section.open = false;
    expect(openTowards("ngo.search", opened)).toBe(false);
    expect(section.open).toBe(false);
  });

  it("opens a menu once more when the page shut it, never when they did", () => {
    const menu = new FakeDialog("menu", target());
    const opener = new FakeElement("button", {
      command: "show-modal",
      commandfor: "menu",
    });
    show(opener, menu);
    const open = (opened: Opened, at: number) => {
      menu.open = false;
      return openTowards("ngo.search", opened, at);
    };
    const changing: Opened = new Map();
    expect(open(changing, 1_000)).toBe(true);
    expect(open(changing, 1_400)).toBe(true);
    expect(open(changing, 1_600)).toBe(false);

    const settled: Opened = new Map();
    expect(open(settled, 1_000)).toBe(true);
    expect(open(settled, 4_000)).toBe(false);
  });

  it("gives the focus to the menu's button first, so closing gives it back", () => {
    const menu = new FakeDialog("menu", target());
    const opener = new FakeElement("button", {
      command: "show-modal",
      commandfor: "menu",
    });
    show(opener, menu);
    expect(search()).not.toBeNull();
    expect(opener.focused).toBe(1);
  });

  it("says when there are several, unless the link names one", () => {
    const [first, second] = [target(), target()];
    const card = (id: string, control: FakeElement) =>
      new FakeElement("article", {}, new FakeElement("h3", { id }), control);
    show(card("one", first), card("two", second));
    expect(findTarget("ngo.search")).toEqual({ el: first, several: true });
    expect(findTarget("ngo.search", "#two")).toEqual({
      el: second,
      several: false,
    });
    expect(findTarget("ngo.search", "#gone")).toEqual({
      el: first,
      several: true,
    });
  });
});
