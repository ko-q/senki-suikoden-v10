// Keep the real text for layout, accessible names and failed image requests.
export function setMenuLabel(element, text, artwork) {
  element.textContent = text;
  element.classList.remove("has-menu-ink");
  if (!artwork) return;

  const image = document.createElement("img");
  image.className = "menu-ink";
  image.alt = "";
  image.draggable = false;
  image.addEventListener("load", () => {
    if (image.parentNode === element) element.classList.add("has-menu-ink");
  }, { once: true });
  element.append(image);
  image.src = new URL(`../../assets/lettering/${artwork}.svg`, import.meta.url).href;
}
