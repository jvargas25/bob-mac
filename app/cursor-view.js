// Bob's cursor and the ring of his click (app/bob-cursor.js): both only play their short move when he presses.
const mark = document.getElementById("mark");
sky.on("press", (ms) => {
  mark.style.setProperty("--press", ms + "ms");
  mark.classList.remove("press");
  // Read once, so the same move starts over.
  void mark.getBoundingClientRect();
  mark.classList.add("press");
});
