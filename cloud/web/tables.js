const grid = document.querySelector("#grid");
const dialog = document.querySelector("dialog");
const large = document.querySelector("#large");
const template = document.querySelector("#card");

function printTables(card) {
  grid.querySelector(".selected")?.classList.remove("selected");
  card?.classList.add("selected");
  window.print();
}
window.addEventListener("afterprint", () => {
  grid.querySelector(".selected")?.classList.remove("selected");
});
document.querySelector("#all").onclick = () => printTables();
document.querySelector("#close").onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  }
};

for (let number = 1; number <= 10; number++) {
  const table = String(number).padStart(2, "0");
  const label = "Table " + table;
  const image = "/codes/Table-" + table + ".png";
  const card = template.content.firstElementChild.cloneNode(true);

  function configure(container) {
    container.querySelector("h2").textContent = label;
    container.querySelector("img").src = image;
    container.querySelector(".open").href = "/?table=" + table;
    const download = container.querySelector(".download");
    download.href = image;
    download.download = "StockistFlow-Table-" + table + ".png";
    container.querySelector(".print").onclick = () => printTables(card);
    for (const action of container.querySelectorAll(".actions > *")) {
      action.setAttribute(
        "aria-label",
        action.textContent.replace(" ↗", "") + " " + label,
      );
    }
  }
  configure(card);
  for (const button of card.querySelectorAll(".zoom,.code")) {
    button.setAttribute("aria-label", "Enlarge " + label + " QR code");
    button.onclick = () => {
      configure(dialog);
      large.alt = label + " QR code";
      dialog.showModal();
    };
  }
  grid.append(card);
}
