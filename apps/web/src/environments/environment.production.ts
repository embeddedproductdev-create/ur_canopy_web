export const environment = {
  production: true,
  dataSource: "api" as "mock" | "api",
  apiBaseUrl: "/api",
  /** Local developer tools the Testing page links to. */
  tools: {
    mongoUi: "http://localhost:8081",
    nodeRed: "http://localhost:1880"
  }
};
