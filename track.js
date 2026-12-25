/* Métricas próprias do funil Dona do Ninho.
   Mede tempo com a aba visível, rolagem máxima, seções vistas e cliques nos botões.
   Sem dados pessoais: cada visita recebe só um código aleatório.
   Os dados vão para uma planilha do Google (App da Web do Apps Script) e,
   em forma de contagem, para o Pixel da Meta como eventos personalizados. */
(function () {
  // URL do App da Web do Google Apps Script (termina em /exec). Vazio = só o Pixel.
  var ENDPOINT = "";

  var qs = new URLSearchParams(location.search);
  var path = location.pathname.replace(/\.html$/, "").replace(/\/$/, "") || "/index";
  // Sessão: o mesmo código segue a pessoa de uma página para outra na mesma aba (quiz -> resultado -> oferta).
  // visita = "sessao.pagina"; o BI usa a parte antes do ponto para seguir a pessoa no funil.
  var sess = "";
  try { sess = sessionStorage.getItem("tk_sess") || ""; } catch (e) {}
  if (!sess) {
    sess = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
    try { sessionStorage.setItem("tk_sess", sess); } catch (e) {}
  }
  var data = {
    visita: sess + "." + Math.random().toString(36).slice(2, 8),
    seq: 0,
    pagina: path,
    segundos: 0,
    rolagem_max: 0,
    secoes: "",
    clicou_comprar: "nao",
    botao: "",
    dispositivo: (window.matchMedia && matchMedia("(pointer:coarse)").matches) || innerWidth < 768 ? "celular" : "computador",
    utm_source: qs.get("utm_source") || "",
    utm_campaign: qs.get("utm_campaign") || "",
    utm_medium: qs.get("utm_medium") || "",
    utm_content: qs.get("utm_content") || "",
    utm_term: qs.get("utm_term") || "",
    origem: (function () { try { return document.referrer ? new URL(document.referrer).hostname : "direto"; } catch (e) { return ""; } })()
  };

  // Pixel: cada evento uma vez por visita
  var fired = {};
  function px(name) {
    if (fired[name]) return;
    fired[name] = 1;
    try { if (typeof fbq === "function") fbq("trackCustom", name, { pagina: data.pagina }); } catch (e) {}
  }

  // Tempo só com a aba visível
  var acc = 0, since = document.visibilityState === "visible" ? Date.now() : null;
  function seconds() { return Math.round((acc + (since ? Date.now() - since : 0)) / 1000); }

  function send() {
    data.segundos = seconds();
    if (!ENDPOINT) return;
    data.seq++;
    var body = JSON.stringify(data);
    try {
      if (!(navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, body))) {
        fetch(ENDPOINT, { method: "POST", body: body, mode: "no-cors", keepalive: true });
      }
    } catch (e) {}
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      if (since) { acc += Date.now() - since; since = null; }
      send();
    } else {
      since = Date.now();
    }
  });
  addEventListener("pagehide", send);

  // Marcos de tempo (também garantem dados se o navegador fechar sem avisar)
  var sentAt = {};
  setInterval(function () {
    var s = seconds();
    if (s >= 30) px("Ficou30s");
    [15, 60, 180].forEach(function (m) { if (s >= m && !sentAt[m]) { sentAt[m] = 1; send(); } });
  }, 5000);

  // Rolagem máxima
  function onScroll() {
    var h = document.documentElement.scrollHeight;
    if (!h) return;
    var p = Math.min(100, Math.round(100 * (scrollY + innerHeight) / h));
    if (p > data.rolagem_max) data.rolagem_max = p;
    if (data.rolagem_max >= 50) px("Rolou50");
    if (data.rolagem_max >= 90) px("Rolou90");
  }
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Seções vistas (marcadas com data-secao no HTML)
  var seen = [];
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var name = e.target.getAttribute("data-secao");
        var enough = e.intersectionRatio >= 0.4 || e.intersectionRect.height >= innerHeight * 0.5;
        if (e.isIntersecting && enough && seen.indexOf(name) < 0) {
          seen.push(name);
          data.secoes = seen.join(",");
          if (name === "oferta") px("ViuPreco");
        }
      });
    }, { threshold: [0, 0.4, 0.8] });
    document.querySelectorAll("[data-secao]").forEach(function (el) { io.observe(el); });
  }

  // Cliques: botões de compra (data-botao) e botões de upsell/downsell da Cakto
  document.addEventListener("click", function (e) {
    var t = e.target;
    var b = t.closest && t.closest("[data-botao]");
    var label = b ? b.getAttribute("data-botao")
      : t.closest && t.closest("cakto-upsell-accept") ? "aceitou"
      : t.closest && t.closest("cakto-upsell-reject") ? "recusou" : "";
    if (!label) return;
    if (b) data.clicou_comprar = "sim";
    data.botao = data.botao ? data.botao + "," + label : label;
    send();
  }, true);
})();
