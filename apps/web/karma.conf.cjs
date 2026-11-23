// Karma settings for `ng test`. The only change from Angular's defaults is a desktop-sized
// headless browser: the default window is ~750 px wide, which falls under the 760 px mobile
// breakpoint, so desktop-only layout (such as the collapsed sidebar) could never be tested.
module.exports = function (config) {
  config.set({
    basePath: "",
    frameworks: ["jasmine"],
    plugins: [
      require("karma-jasmine"),
      require("karma-chrome-launcher"),
      require("karma-jasmine-html-reporter"),
      require("karma-coverage")
    ],
    client: { jasmine: {}, clearContext: false },
    reporters: ["progress", "kjhtml"],
    customLaunchers: {
      ChromeHeadlessDesktop: {
        base: "ChromeHeadless",
        flags: ["--window-size=1280,900"]
      }
    },
    browsers: ["ChromeHeadlessDesktop"],
    restartOnFileChange: true
  });
};
