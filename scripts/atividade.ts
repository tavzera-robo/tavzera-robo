import { writeFileSync } from 'node:fs';

type Dia = { data: string; total: number };
type Cores = { tinta: string; suave: string; linha: string; acento: string };
type Resumo = {
  dias: Dia[];
  total: number;
  ativos: number;
  sequencia: Dia[];
  recentes: Dia[];
  hoje: string;
};

const USUARIO = 'tavzera-robo';
const DIAS_NO_ANO = 365;
const DIAS_NO_GRAFICO = 84;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const FONTE = '-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans",Helvetica,Arial,sans-serif';
const CORES: Record<'light' | 'dark', Cores> = {
  light: { tinta: '#1f2328', suave: '#59636e', linha: '#d1d9e0', acento: '#2b6591' },
  dark: { tinta: '#f0f6fc', suave: '#9198a1', linha: '#3d444d', acento: '#78a9cf' },
};
const CONSULTA = `query($login: String!, $de: DateTime!, $ate: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $de, to: $ate) {
      contributionCalendar { weeks { contributionDays { date contributionCount } } }
    }
  }
}`;

const campo = (valor: unknown, nome: string): unknown =>
  typeof valor === 'object' && valor !== null ? (valor as Record<string, unknown>)[nome] : undefined;

const somarDias = (data: string, dias: number): string => {
  const instante = new Date(`${data}T00:00:00Z`);
  instante.setUTCDate(instante.getUTCDate() + dias);
  return instante.toISOString().slice(0, 10);
};

const hojeEmSaoPaulo = (): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const mes = (data: string): string => MESES[Number(data.slice(5, 7)) - 1] ?? '';
const diaMes = (data: string): string => `${Number(data.slice(8))} ${mes(data)}`;
const diaMesAno = (data: string): string => `${diaMes(data)} ${data.slice(0, 4)}`;
const numero = (valor: number): string => valor.toLocaleString('pt-BR');

const periodo = (dias: Dia[]): string => {
  const de = dias[0]?.data ?? '';
  const ate = dias.at(-1)?.data ?? '';
  const inicio = de.slice(0, 4) === ate.slice(0, 4) ? diaMes(de) : diaMesAno(de);
  return `${inicio} a ${diaMesAno(ate)}`;
};

async function consultar(token: string, hoje: string): Promise<unknown> {
  const resposta = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'atividade-do-perfil',
    },
    body: JSON.stringify({
      query: CONSULTA,
      variables: {
        login: USUARIO,
        de: `${somarDias(hoje, 1 - DIAS_NO_ANO)}T00:00:00-03:00`,
        ate: `${hoje}T23:59:59-03:00`,
      },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!resposta.ok) throw new Error(`a API respondeu com status ${resposta.status}`);
  return resposta.json();
}

function validar(resposta: unknown, hoje: string): Dia[] {
  if (campo(resposta, 'errors') !== undefined) throw new Error('a API devolveu erro na consulta');
  const colecao = campo(campo(campo(resposta, 'data'), 'user'), 'contributionsCollection');
  const semanas = campo(campo(colecao, 'contributionCalendar'), 'weeks');
  if (!Array.isArray(semanas)) throw new Error('resposta sem calendário');
  const porData = new Map<string, number>();
  for (const semana of semanas) {
    const diasDaSemana = campo(semana, 'contributionDays');
    if (!Array.isArray(diasDaSemana)) throw new Error('semana inválida');
    for (const dia of diasDaSemana) {
      const data = campo(dia, 'date');
      const total = campo(dia, 'contributionCount');
      if (typeof data !== 'string' || typeof total !== 'number' || !Number.isInteger(total) || total < 0) {
        throw new Error('dia inválido');
      }
      porData.set(data, total);
    }
  }
  return Array.from({ length: DIAS_NO_ANO }, (_, indice) => {
    const data = somarDias(hoje, indice + 1 - DIAS_NO_ANO);
    const total = porData.get(data);
    if (total === undefined) throw new Error(`calendário incompleto em ${data}`);
    return { data, total };
  });
}

function resumir(dias: Dia[], hoje: string): Resumo {
  const total = dias.reduce((soma, dia) => soma + dia.total, 0);
  if (total === 0) throw new Error('total de contribuições igual a zero');
  let atual: Dia[] = [];
  let sequencia: Dia[] = [];
  for (const dia of dias) {
    atual = dia.total > 0 ? [...atual, dia] : [];
    if (atual.length > sequencia.length) sequencia = atual;
  }
  return {
    dias,
    total,
    ativos: dias.filter((dia) => dia.total > 0).length,
    sequencia,
    recentes: dias.slice(-DIAS_NO_GRAFICO),
    hoje,
  };
}

function grafico(dias: Dia[], largura: number, topo: number, altura: number, cores: Cores): string {
  const passo = largura / dias.length;
  const base = topo + altura;
  const maximo = Math.max(...dias.map((dia) => dia.total), 1);
  const indiceMaximo = dias.findIndex((dia) => dia.total === maximo);
  const barra = (passo * 0.7).toFixed(2);
  const barras = dias
    .map((dia, indice) => {
      if (dia.total === 0) return '';
      const tamanho = Math.max((dia.total / maximo) * altura, 2);
      return `<rect x="${(indice * passo).toFixed(2)}" y="${(base - tamanho).toFixed(1)}" width="${barra}" height="${tamanho.toFixed(1)}"/>`;
    })
    .join('');
  const marcas = dias
    .map((dia, indice) => {
      const x = indice * passo;
      if (!dia.data.endsWith('-01') || x > largura - 30) return '';
      return `<path fill="${cores.linha}" d="M${x.toFixed(1)} ${base}h1v6h-1z"/><text class="p" x="${x.toFixed(1)}" y="${base + 22}">${mes(dia.data)}</text>`;
    })
    .join('');
  const rotuloMaximo =
    indiceMaximo < 0
      ? ''
      : `<text class="p" x="${Math.min(Math.max((indiceMaximo + 0.35) * passo, 14), largura - 14).toFixed(1)}" y="${topo - 6}" text-anchor="middle">${numero(maximo)}</text>`;
  return `<g fill="${cores.acento}">${barras}</g>
<path fill="${cores.linha}" d="M0 ${base}h${largura}v1H0z"/>${marcas}
${rotuloMaximo}`;
}

function desenhar(resumo: Resumo, cores: Cores, estreito: boolean): string {
  const largura = estreito ? 328 : 850;
  const indicadores: [number, string, string][] = [
    [resumo.total, 'contribuições em 12 meses', periodo(resumo.dias)],
    [resumo.ativos, 'dias com contribuição', periodo(resumo.dias)],
    [resumo.sequencia.length, 'dias na maior sequência', periodo(resumo.sequencia)],
  ];
  const blocos = indicadores
    .map(([valor, rotulo, datas], indice) => {
      if (estreito) {
        const y = 24 + indice * 58;
        return `<text class="n" x="0" y="${y + 6}">${numero(valor)}</text><text x="92" y="${y - 6}">${rotulo}</text><text class="p" x="92" y="${y + 15}">${datas}</text>`;
      }
      const x = indice * 290;
      return `<text class="n" x="${x}" y="34">${numero(valor)}</text><text x="${x}" y="62">${rotulo}</text><text class="p" x="${x}" y="84">${datas}</text>`;
    })
    .join('\n');
  const titulo = estreito ? 206 : 136;
  const topo = estreito ? 260 : 170;
  const alturaGrafico = 90;
  const rodape = topo + alturaGrafico + 52;
  const datasGrafico = `${periodo(resumo.recentes)} (12 semanas)`;
  const cabecalho = estreito
    ? `<text class="h" x="0" y="${titulo}">Contribuições por dia</text><text class="p" x="0" y="${titulo + 21}">${datasGrafico}</text>`
    : `<text class="h" x="0" y="${titulo}">Contribuições por dia</text><text class="p" x="${largura}" y="${titulo}" text-anchor="end">${datasGrafico}</text>`;
  const descricao = `${indicadores.map(([valor, rotulo, datas]) => `${numero(valor)} ${rotulo}, ${datas}.`).join(' ')} Gráfico diário de ${datasGrafico}. Atualizado em ${diaMesAno(resumo.hoje)}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${rodape + 8}" viewBox="0 0 ${largura} ${rodape + 8}" role="img" aria-labelledby="t d"><title id="t">Atividade no GitHub</title><desc id="d">${descricao}</desc><style>text{font:400 16px ${FONTE};fill:${cores.tinta}}.n{font-size:${estreito ? 30 : 38}px;font-weight:600}.h{font-weight:600}.p{font-size:14px;fill:${cores.suave}}</style>
${blocos}
${cabecalho}
${grafico(resumo.recentes, largura, topo, alturaGrafico, cores)}
<text class="p" x="0" y="${rodape}">Atualizado em ${diaMesAno(resumo.hoje)}</text>
</svg>
`;
}

async function principal(): Promise<void> {
  const token = process.env['GITHUB_TOKEN'];
  if (!token) throw new Error('defina a variável GITHUB_TOKEN');
  const hoje = hojeEmSaoPaulo();
  const resumo = resumir(validar(await consultar(token, hoje), hoje), hoje);
  const arquivos = (['light', 'dark'] as const).flatMap((tema) =>
    [false, true].map((estreito) => ({
      destino: new URL(`../assets/atividade${estreito ? '-estreito' : ''}-${tema}.svg`, import.meta.url),
      conteudo: desenhar(resumo, CORES[tema], estreito),
    })),
  );
  for (const { destino, conteudo } of arquivos) writeFileSync(destino, conteudo);
  console.log(`Painel atualizado: ${resumo.total} contribuições, ${resumo.ativos} dias, sequência de ${resumo.sequencia.length}.`);
}

principal().catch((erro: unknown) => {
  console.error(`Painel não atualizado: ${erro instanceof Error ? erro.message : 'falha desconhecida'}`);
  process.exitCode = 1;
});
