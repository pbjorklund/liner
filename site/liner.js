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
const dialog = document.querySelector("dialog");
for (const link of document.querySelectorAll("a[data-description]"))
  link.addEventListener("click", (event) => {
    if (!dialog.showModal || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    event.preventDefault();
    const full = dialog.querySelector("img");
    full.src = link.href;
    full.alt = link.dataset.description;
    dialog.showModal();
    dialog.scrollTo(0, 0);
  });
dialog.addEventListener("click", () => dialog.close());
