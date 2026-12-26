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
const views = {
  follow: [preview.alt, caption.textContent.trim()],
  pin: [
    "A dashed line joins footnote 2 to its pinned note. Footnote 3 is live.",
    "Click a number to pin its note. When you're ready to catch up, choose Resume live.",
  ],
  tv: [
    "TV mode shows one annotation beside the current line in large type.",
    "On Linux or Windows, open Settings and choose Enter TV mode. The left and right arrow keys change notes without skipping through the song.",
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
    preview.alt = alt;
    preview.src = screen.href = "screens/" + view + ".webp";
  });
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
for (const link of [screen, document.querySelector(".artwork-link")])
  link.addEventListener("click", (event) => {
    if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    event.preventDefault();
    const full = dialog.querySelector("img");
    full.src = link.href;
    full.alt =
      link === screen
        ? preview.alt
        : "The Night Service sleeve with a vinyl pressing selected.";
    dialog.showModal();
    dialog.scrollTo(0, 0);
  });
dialog.addEventListener("click", () => dialog.close());
