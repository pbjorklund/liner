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
  follow: [preview.alt, caption.textContent],
  pin: [
    "A dashed line connects footnote 2 to its pinned note while footnote 3 is live.",
    "Still reading when the next line hits? Click the note to bring its verse back into view. The song keeps playing. Choose Resume live to catch up.",
  ],
  artwork: [
    "Liner shows the cover of Night Service and a selector for different pressings.",
    "Open the cover and turn the pages. A different pressing can have a different back cover, booklet or poster. You can add your own scans, too.",
  ],
  tv: [
    "TV mode pairs the cover and a single note with large, highlighted lyrics.",
    "Put Liner on the big screen. The current line stays near the top so you can read ahead. Use the arrow keys to browse notes without interrupting the song.",
  ],
  reader: [
    "The standalone desktop reader shows the song summary, lyrics and notes in one column.",
    "No player running? Look up a song on your computer, open a TXT or LRC file and read the whole verse with its notes underneath.",
  ],
  android: [
    "Android shows notes directly beneath the lines they explain.",
    "On Android, notes start open beneath each passage. Tap a name to fold one away, or collapse them all to read just the lyrics.",
  ],
};
const buttons = document.querySelectorAll(".modes button");
for (const button of buttons)
  button.addEventListener("click", () => {
    const view = button.dataset.view;
    for (const other of buttons)
      other.setAttribute("aria-pressed", String(button === other));
    const [alt, text] = views[view];
    preview.alt = alt;
    preview.src = screen.href = "screens/" + view + ".webp";
    caption.textContent = text;
    screen.classList.toggle("vertical", view === "android");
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
