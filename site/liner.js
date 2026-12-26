const sleeve = document.querySelector(".sleeve");
const description = document.querySelector("#jacket-description");
const front = description.textContent;
sleeve.addEventListener("click", () => {
  const flipped = sleeve.getAttribute("aria-pressed") !== "true";
  sleeve.setAttribute("aria-pressed", String(flipped));
  description.textContent = flipped
    ? Array.from(sleeve.querySelectorAll(".back > span"))
        .map((el) => el.innerText)
        .join(" ")
    : front;
});
const screen = document.querySelector(".screen");
const preview = screen.querySelector("img");
const caption = document.querySelector("figcaption");
const phone = document.querySelector(".phone-frame");
const views = {
  follow: [preview.alt, caption.textContent.trim()],
  pin: [
    "A dashed line joins footnote 2 to its pinned note. Footnote 3 is live.",
    "Click a number to pin its note. When you're ready to catch up, choose Resume live.",
  ],
  artwork: [
    "The Night Service sleeve with a vinyl pressing selected.",
    "Click the cover to see scans for that pressing. Use the arrow keys to turn the pages, or add your own scans.",
  ],
  tv: [
    "TV mode shows one annotation beside the current line in large type.",
    "On Linux or Windows, open Settings and choose Enter TV mode. The left and right arrow keys change notes without skipping through the song.",
  ],
  android: [
    phone.querySelector("img").alt,
    "Scroll inside the phone to read all six notes. In the app, tap a name to collapse one note or choose Collapse all to read just the lyrics.",
  ],
  reader: [
    "A desktop reader with notes below each passage in a single column.",
    "Open a TXT or LRC file to read at your own pace. When you select a song on Genius, Liner matches the notes to the words in your file.",
  ],
};
const buttons = document.querySelectorAll(".modes button");
for (const button of buttons)
  button.addEventListener("click", () => {
    const view = button.dataset.view;
    for (const other of buttons)
      other.setAttribute("aria-pressed", String(button === other));
    const [alt, text] = views[view];
    caption.textContent = text;
    const mobile = view === "android";
    screen.hidden = mobile;
    phone.hidden = !mobile;
    if (mobile) {
      phone.scrollTop = 0;
      return;
    }
    preview.alt = alt;
    preview.src = screen.href = "screens/" + view + ".webp";
  });
// Browsers do not always carry a wheel scroll past the end of a scroll box
// into the page. A new wheel turn at an edge moves the page instead.
let lastWheel = 0;
document.querySelector(".phone-frame").addEventListener(
  "wheel",
  (event) => {
    const now = performance.now(),
      fresh = now - lastWheel > 150;
    lastWheel = now;
    const el = event.currentTarget,
      atEnd =
        event.deltaY > 0 &&
        el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      atStart = event.deltaY < 0 && el.scrollTop <= 0;
    if (fresh && (atEnd || atStart))
      window.scrollBy({ top: event.deltaY, behavior: "instant" });
  },
  { passive: true },
);
document.querySelector(".modes").addEventListener("keydown", (event) => {
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key))
    return;
  event.preventDefault();
  const index = Array.from(buttons).indexOf(event.target);
  const direction = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1;
  const next = buttons[(index + direction + buttons.length) % buttons.length];
  next.focus({ preventScroll: true });
  next.click();
});
const dialog = document.querySelector("dialog");
screen.addEventListener("click", (event) => {
  if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey)
    return;
  event.preventDefault();
  const full = dialog.querySelector("img");
  full.src = preview.src;
  full.alt = preview.alt;
  dialog.showModal();
  dialog.scrollTo(0, 0);
});
dialog.addEventListener("click", () => dialog.close());
