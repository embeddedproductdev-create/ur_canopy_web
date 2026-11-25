export const environment = {
  production: false,
  dataSource: "mock" as "mock" | "api",
  apiBaseUrl: "http://localhost:3000/api",
  /** Local developer tools the Testing page links to. */
  tools: {
    mongoUi: "http://localhost:8081",
    nodeRed: "http://localhost:1880"
  }
};
