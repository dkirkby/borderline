// A three-row letter pad that stands in for the phone's own keyboard, which would hide half
// the globe. There is no space bar: names are matched without their spaces, and suggestions add them.

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const REPEAT_AFTER_MS = 400, REPEAT_EVERY_MS = 70;

export class Pad {
  // `onchange` runs after each key; `submit` runs for Go.
  constructor(el, input, { onchange, submit }) {
    this.el = el;
    this.input = input;
    this.onchange = onchange;
    this.on = false;
    ROWS.forEach((letters, r) => {
      const row = document.createElement("div");
      if (r === 2) row.append(this.#key("⌫", "Delete letter", "wide", () => this.erase(), true));
      for (const c of letters) row.append(this.#key(c.toUpperCase(), c, "", () => this.type(c)));
      if (r === 2) {
        const go = this.#key("Go", "Go", "wide primary", null);
        go.type = "submit";
        row.append(go);
      }
      el.append(row);
    });
    // A keyboard attached to the phone or tablet still works.
    document.addEventListener("keydown", (e) => {
      if (!this.on || !el.offsetParent || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\p{L}$/u.test(e.key) || (e.key === " " && !e.target.closest("button, label, input[type=checkbox]"))) this.type(e.key);
      else if (e.key === "Backspace") this.erase();
      else if (e.key === "Enter" && !e.target.closest("button, label")) submit();
      else return;
      if (e.key !== "Enter") e.preventDefault();
    });
  }

  set(on) {
    this.on = on;
    this.el.hidden = !on;
    this.input.readOnly = on; // keeps the phone's keyboard from opening
    this.input.form.classList.toggle("compact", on);
    if (on) this.input.blur();
  }

  // After a rejected answer the next letter starts afresh, but delete edits it.
  startOver() { this.fresh = true; }

  type(letter) {
    const old = this.fresh ? "" : this.input.value;
    if (letter === " " && (!old || old.endsWith(" "))) return;
    this.put(old + (old && !old.endsWith(" ") ? letter.toLowerCase() : letter.toUpperCase()));
  }

  erase() { this.put(this.input.value.trimEnd().slice(0, -1)); }

  put(value) {
    this.fresh = false;
    this.input.value = value;
    this.onchange();
  }

  #key(text, name, style, act, repeats = false) {
    const key = document.createElement("button");
    key.type = "button";
    key.className = `key ${style}`;
    key.textContent = text;
    key.setAttribute("aria-label", name);
    if (!act) return key;
    let timer;
    const stop = () => { clearTimeout(timer); clearInterval(timer); };
    key.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      act(); // on touch rather than release, so fast typing keeps up
      if (repeats) timer = setTimeout(() => { timer = setInterval(act, REPEAT_EVERY_MS); }, REPEAT_AFTER_MS);
    });
    for (const end of ["pointerup", "pointercancel", "pointerleave"]) key.addEventListener(end, stop);
    // Screen readers and keyboards click without a pointer.
    key.addEventListener("click", (e) => { if (e.detail === 0) act(); });
    key.addEventListener("contextmenu", (e) => e.preventDefault());
    return key;
  }
}
