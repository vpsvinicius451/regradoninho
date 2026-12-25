/* BI do Dona do Ninho: recebe os passos do site e os avisos de venda, e entrega os números para o painel.html.
   Guarda no banco Redis (Upstash) ligado a este projeto da Vercel, na aba Storage.
   Não guarda nome, e-mail, telefone, CPF nem as respostas do teste.
   As senhas não estão aqui: abaixo ficam só as impressões digitais (SHA-256) delas. */
const crypto = require('crypto');
const SENHA_PAINEL = '72e393b6d56e390782735eac8be47b9851f6f0c6c47719b87492481cd3e32955';
const SENHA_VENDA = 'a6e90bd1ef791e4c4fb9a3dba2a0cb15d42eaa97a87051e040fc78234a2ee7e4';
const FUSO = 'America/Sao_Paulo';
const ETAPAS = [
  ['p1', 'Abriu o teste'], ['p2', 'Respondeu a pergunta 1'], ['p3', 'Respondeu a pergunta 2'],
  ['p4', 'Respondeu a pergunta 3'], ['p5', 'Respondeu a pergunta 4'], ['p6', 'Respondeu a pergunta 5'],
  ['info', 'Respondeu a pergunta 6'], ['p7', 'Passou da explicação da migalha'],
  ['p8', 'Respondeu a pergunta 7'], ['p9', 'Respondeu a pergunta 8'],
  ['res', 'Viu o resultado'], ['oferta', 'Abriu a oferta'], ['clique', 'Foi para o checkout'], ['compra', 'Comprou']
];

const confere = (s, h) => typeof s === 'string' && s.length < 100 && crypto.createHash('sha256').update(s).digest('hex') === h;
const dia = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: FUSO });
/* Só letras, números e pontuação simples */
function limpo(v, max) {
  return String(v == null ? '' : v).replace(/[^0-9A-Za-zÀ-ÿ_.: -]/g, '').replace(/^[^0-9A-Za-zÀ-ÿ]+/, '').slice(0, max || 40);
}

/* A Vercel cria estas variáveis sozinha quando o banco é ligado ao projeto. O começo do nome pode mudar. */
function banco() {
  const acha = re => { const k = Object.keys(process.env).find(n => re.test(n) && !/READ_ONLY/.test(n)); return k && process.env[k]; };
  const url = acha(/(KV_REST_API_URL|REDIS_REST_URL)$/), token = acha(/(KV_REST_API_TOKEN|REDIS_REST_TOKEN)$/);
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}
async function redis(comandos) {
  const b = banco(); if (!b) throw new Error('sem banco');
  const r = await fetch(b.url + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + b.token }, body: JSON.stringify(comandos) });
  if (!r.ok) throw new Error('banco respondeu ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

/* Uma linha por visita. Só troca se o aviso for mais novo, porque dois avisos podem chegar fora de ordem. */
const GUARDA = "local a=redis.call('HGET',KEYS[1],ARGV[1]) if a and tonumber(string.match(a,'^%d+'))>=tonumber(ARGV[2]) then return 0 end redis.call('HSET',KEYS[1],ARGV[1],ARGV[3]) return 1";

function lerPasso(b) {
  const visita = limpo(b.s, 20), max = ETAPAS.findIndex(x => x[0] === b.e), q = Math.floor(Number(b.q));
  if (!/^dn[a-z0-9]{8,16}$/.test(visita) || max < 0 || b.e === 'compra' || !(q >= 1 && q <= 99)) return null; // compra só entra pela Kiwify
  const t = Number(b.t), agora = Date.now(), ini = t > agora - 1296e5 && t <= agora ? t : agora;
  const linha = [q, max, b.f ? 1 : 0, limpo(b.h, 3), limpo(b.o), limpo(b.v), limpo(b.m, 12), b.d === 'celular' ? 'celular' : 'computador', b.n === 'oferta' ? 'oferta' : 'teste'];
  return ['EVAL', GUARDA, 1, 'visitas:' + dia(ini), visita, String(q), linha.join('|')];
}

function lerVenda(b, bruto) {
  var o = b.order || b, id = limpo(o.order_id || o.id, 60);
  var sit = { paid: 'paga', approved: 'paga', waiting_payment: 'esperando', refunded: 'devolvida', chargedback: 'devolvida', refused: 'recusada' }[o.order_status];
  if (!id || !sit) return null; // carrinho abandonado e outros avisos não entram
  var c = o.Commissions || {}, prod = o.Product || {};
  var cent = Number(c.product_base_price || c.charge_amount || 0) || 0;
  var achou = String(bruto).match(/dn[a-z0-9]{8,16}(?=")/);
  return [id, sit, limpo(prod.product_name || 'produto', 60), cent, limpo(o.payment_method, 20), achou ? achou[0] : ''];
}

function limites(p) {
  const h = Date.now(), d = 864e5;
  if (p === 'hoje') return [dia(h), dia(h)];
  if (p === 'ontem') return [dia(h - d), dia(h - d)];
  if (p === '7') return [dia(h - 6 * d), dia(h)];
  if (p === '30') return [dia(h - 29 * d), dia(h)];
  return ['0000', '9999'];
}

async function numeros(periodo) {
  const lim = limites(periodo);
  let [dias, vendas] = await redis([['SMEMBERS', 'dias'], ['LRANGE', 'vendas', 0, -1]]);
  dias = dias.filter(d => d >= lim[0] && d <= lim[1]).sort();
  const V = {};
  if (dias.length) (await redis(dias.map(d => ['HGETALL', 'visitas:' + d]))).forEach((l, i) => {
    for (let j = 0; j < l.length; j += 2) {
      const c = l[j + 1].split('|');
      V[l[j]] = { dia: dias[i], max: +c[1], fim: c[2] === '1', gancho: c[3], origem: c[4], video: c[5], mig: c[6], ap: c[7], entrada: c[8] };
    }
  });
  const r = resumir(V, vendas.map(x => { const l = JSON.parse(x); return l.concat(dia(l[0])); }), lim);
  r.atualizado = new Date().toLocaleString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
  return r;
}

/* Conta tudo. vendas: [quando, pedido, situacao, produto, centavos, pagamento, visita, dia] */
function resumir(visitas, vendas, lim) {
  var ordem = {}; ETAPAS.forEach(function (x, i) { ordem[x[0]] = i; });
  var iRes = ordem.res, iOferta = ordem.oferta, iClique = ordem.clique, iCompra = ordem.compra;
  var V = visitas;
  // Cada pedido vale a última situação. Devolvida nunca volta a ser paga por aviso atrasado.
  var P = {};
  vendas.slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (l) {
    var o = P[l[1]] || (P[l[1]] = { pagoDia: '', dia: l[7], sit: '' });
    if (l[2] === 'paga' && !o.pagoDia) o.pagoDia = l[7];
    if (!(o.sit === 'devolvida' || (o.sit === 'paga' && l[2] !== 'devolvida'))) o.sit = l[2];
    o.prod = l[3]; o.cent = Number(l[4]) || 0; o.visita = l[6] || o.visita || '';
  });
  var dentro = function (d) { return d >= lim[0] && d <= lim[1]; };
  var k = { visitas: 0, diretas: 0, terminou: 0, oferta: 0, fim: 0, clique: 0, vendas: 0, extras: 0, centavos: 0, devolvidas: 0, esperando: 0, semVisita: 0 };
  var dias = {}, pegaDia = function (d) { return dias[d] || (dias[d] = { dia: d, visitas: 0, vendas: 0, centavos: 0 }); };
  Object.keys(P).forEach(function (id) {
    var o = P[id], extra = /datas sem dor/i.test(o.prod);
    if (o.sit === 'paga') {
      if (!extra && V[o.visita]) V[o.visita].max = iCompra;
      if (dentro(o.pagoDia)) {
        k.centavos += o.cent; pegaDia(o.pagoDia).centavos += o.cent;
        if (extra) k.extras++; else { k.vendas++; pegaDia(o.pagoDia).vendas++; if (!V[o.visita]) k.semVisita++; }
      }
    } else if (o.sit === 'devolvida' && dentro(o.dia)) k.devolvidas++;
    else if (o.sit === 'esperando' && !extra && dentro(o.dia)) k.esperando++;
  });
  var conta = ETAPAS.map(function () { return 0; }), grupos = { gancho: {}, origem: {}, video: {}, migalha: {}, aparelho: {} };
  Object.keys(V).forEach(function (id) {
    var v = V[id]; if (!dentro(v.dia)) return;
    k.visitas++; pegaDia(v.dia).visitas++;
    if (v.entrada === 'oferta') k.diretas++;
    else { for (var i = 0; i <= v.max; i++) conta[i]++; if (v.max >= iRes) k.terminou++; }
    if (v.max >= iOferta) k.oferta++;
    if (v.fim) k.fim++;
    if (v.max >= iClique) k.clique++;
    var chaves = { gancho: v.gancho || '1', origem: v.origem || 'direto', video: v.video, migalha: v.mig, aparelho: v.ap };
    Object.keys(chaves).forEach(function (g) {
      var n = chaves[g]; if (!n) return;
      var x = grupos[g][n] || (grupos[g][n] = { nome: n, visitas: 0, terminou: 0, clique: 0, compra: 0 });
      x.visitas++; if (v.max >= iRes) x.terminou++; if (v.max >= iClique) x.clique++; if (v.max >= iCompra) x.compra++;
    });
  });
  Object.keys(grupos).forEach(function (g) {
    grupos[g] = Object.keys(grupos[g]).map(function (n) { return grupos[g][n]; }).sort(function (a, b) { return b.visitas - a.visitas; }).slice(0, 15);
  });
  return {
    k: k, grupos: grupos,
    funil: ETAPAS.map(function (x, i) { return { nome: x[1], n: conta[i] }; }),
    dias: Object.keys(dias).sort().map(function (d) { return dias[d]; }).slice(-30)
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  try {
    if (req.method === 'POST') {
      let b = req.body; if (Buffer.isBuffer(b)) b = b.toString();
      const bruto = typeof b === 'string' ? b : JSON.stringify(b || {});
      if (bruto.length > 60000) return res.status(413).end();
      const corpo = JSON.parse(bruto);
      if (q.venda !== undefined) {
        if (!confere(q.venda, SENHA_VENDA)) return res.status(403).end();
        const v = lerVenda(corpo, bruto);
        if (v) await redis([['RPUSH', 'vendas', JSON.stringify([Date.now()].concat(v))]]);
      } else {
        const c = lerPasso(corpo);
        if (c) await redis(corpo.q <= 2 ? [c, ['SADD', 'dias', c[3].slice(8)]] : [c]);
      }
      return res.status(200).json({ ok: true });
    }
    if (!confere(req.headers['x-painel'], SENHA_PAINEL)) return res.status(403).json({ erro: 'Senha errada. Abra pelo link completo do painel.' });
    if (!banco()) return res.status(200).json({ erro: 'Falta ligar o banco: na Vercel, aba Storage, crie o Upstash Redis, conecte a este projeto e publique de novo.' });
    return res.status(200).json(await numeros(q.p));
  } catch (e) {
    console.error(e.message);
    if (req.method === 'POST') return res.status(e instanceof SyntaxError ? 400 : 500).json({ ok: false });
    return res.status(500).json({ erro: 'Não consegui ler o banco. Tente de novo em um minuto.' });
  }
};
