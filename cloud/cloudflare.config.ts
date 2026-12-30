export default {
  worker: {
    name: "stockistflow-cafe-demo",
    entrypoint: "./worker.mjs",
    compatibilityDate: "2026-12-20",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    triggers: [
      { type: "scheduled", schedule: "*/5 * * * *" },
      { type: "scheduled", schedule: "31 18 * * *" },
    ],
    previewUrls: false,
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: { type: "assets" },
      DB: {
        type: "d1",
        name: "stockistflow-cafe-demo",
        id: "22e271f1-f4f9-4f0a-b929-14f56782d3c1",
      },
    },
  },
};
