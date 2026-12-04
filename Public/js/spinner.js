function mostrarSpinnerDashFinanceira() {
  var dashboard = document.getElementById("billing-dashboard");
  if (!dashboard) return;

  dashboard.setAttribute("aria-busy", "true");
  dashboard.classList.add("dashboard-loading");
}

function ocultarSpinnerDashFinanceira() {
  var dashboard = document.getElementById("billing-dashboard");
  if (!dashboard) return;

  dashboard.setAttribute("aria-busy", "false");
  dashboard.classList.remove("dashboard-loading");
}
