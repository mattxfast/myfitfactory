(function () {
  try {
    var colors = {light: "#f5f5f0", dark: "#121212", massilia: "#f4f4f4", massilia2: "#0d0d0d"};
    var theme = localStorage.getItem("fitfactory-default-theme");
    if (Object.hasOwn(colors, theme)) {
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="theme-color"]').content = colors[theme];
    }
  } catch (e) {}
})();
