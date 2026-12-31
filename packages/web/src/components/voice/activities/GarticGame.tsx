import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';
import { computeEffectiveBrushSize, floodFillCanvas } from './canvasDrawing';

type WordCategoryId =
  | 'all'
  | 'animals'
  | 'food'
  | 'objects'
  | 'places'
  | 'sports'
  | 'characters'
  | 'games'
  | 'movies'
  | 'professions'
  | 'nature';

const WORD_CATEGORIES: Record<Exclude<WordCategoryId, 'all'>, readonly string[]> = {
  animals: [
    'capivara', 'tucano', 'jacare', 'cachorro', 'gato', 'pinguim', 'baleia',
    'caranguejo', 'camaleao', 'dinossauro', 'elefante', 'girafa', 'tubarao',
    'polvo', 'borboleta', 'coruja', 'leao', 'macaco', 'tartaruga', 'panda',
    'canguru', 'golfinho', 'aguia', 'lobo', 'flamingo', 'ornitorrinco',
    'preguica', 'tamandua', 'onca pintada', 'arara', 'hipopotamo', 'rinoceronte',
    'zebra', 'tigre', 'urso polar', 'raposa', 'esquilo', 'castor', 'lontra',
    'foca', 'morsa', 'cavalo marinho', 'agua viva', 'estrela do mar', 'lagosta',
    'camarao', 'peixe palhaco', 'arraia', 'enguia', 'piranha', 'sapo', 'cobra',
    'lagarto', 'iguana', 'dragao de komodo', 'galo', 'galinha', 'pato', 'cisne',
    'pavao', 'avestruz', 'pelicano', 'gaivota', 'pombo', 'beija flor', 'papagaio',
    'morcego', 'porco espinho', 'tatu', 'coelho', 'hamster', 'rato', 'ovelha',
    'vaca', 'porco', 'cavalo', 'burro', 'cabra', 'lhama', 'camelo', 'cervo',
    'alce', 'bufalo', 'gorila', 'chimpanze', 'koala', 'suricato', 'hiena',
    'guepardo', 'abelha', 'formiga', 'joaninha', 'aranha', 'escorpiao', 'libelula',
    'louva deus', 'gafanhoto', 'grilo', 'caracol', 'minhoca', 'besouro',
  ],
  food: [
    'coxinha', 'churrasco', 'brigadeiro', 'pao de queijo', 'feijoada', 'pastel',
    'acai', 'hamburguer', 'sorvete', 'pizza', 'abacaxi', 'cafe', 'pipoca',
    'lasanha', 'sushi', 'taco', 'melancia', 'morango', 'bolo de cenoura',
    'pudim', 'batata frita', 'cachorro quente', 'panqueca', 'macarrao',
    'churros', 'tapioca', 'espetinho', 'milho verde', 'queijo', 'chocolate',
    'beijinho', 'pacoca', 'rapadura', 'cocada', 'pe de moleque', 'pamonha',
    'curau', 'canjica', 'cuscuz', 'acaraje', 'moqueca', 'vatapa', 'farofa',
    'strogonoff', 'empadinha', 'esfiha', 'kibe', 'bolinho de chuva', 'sonho',
    'croissant', 'waffle', 'donut', 'cupcake', 'torta de limao', 'cheesecake',
    'brownie', 'milkshake', 'vitamina', 'suco de laranja', 'limonada', 'agua de coco',
    'caldo de cana', 'guarana', 'chimarrrao', 'cha gelado', 'cappuccino', 'banana',
    'maca', 'uva', 'laranja', 'manga', 'caju', 'goiaba', 'maracuja', 'kiwi',
    'cereja', 'pessego', 'pera', 'abacate', 'coco', 'limao', 'tomate', 'cenoura',
    'brocolis', 'alface', 'batata', 'cebola', 'alho', 'pimentao', 'berinjela',
    'ovo frito', 'omelete', 'bife', 'frango assado', 'peixe frito', 'camarao empanado',
    'arroz com feijao', 'sopa', 'sanduiche', 'burrito', 'ramen', 'algodao doce',
  ],
  objects: [
    'violao', 'foguete', 'bicicleta', 'aviao', 'submarino', 'pipa', 'helicoptero',
    'guitarra', 'relogio', 'oculos', 'guarda chuva', 'chave', 'lampada', 'tesoura',
    'martelo', 'mochila', 'camera', 'telefone', 'teclado', 'controle remoto',
    'telescopio', 'bussola', 'espada', 'escudo', 'coroa', 'trofeu', 'ancora',
    'ventilador', 'abajur', 'skate', 'patins', 'patinete', 'moto', 'carro',
    'onibus', 'trem', 'navio', 'barco a vela', 'canoa', 'balao de ar quente',
    'trator', 'caminhao', 'ambulancia', 'carro de policia', 'caminhao de bombeiro',
    'sofa', 'cadeira', 'mesa', 'cama', 'travesseiro', 'cobertor', 'espelho',
    'porta', 'janela', 'escada', 'elevador', 'geladeira', 'fogao', 'microondas',
    'liquidificador', 'torradeira', 'cafeteira', 'panela', 'frigideira', 'garfo',
    'faca', 'colher', 'prato', 'copo', 'xicara', 'garrafa', 'vassoura', 'rodo',
    'balde', 'sabonete', 'escova de dentes', 'chuveiro', 'banheira', 'toalha',
    'livro', 'caderno', 'lapis', 'caneta', 'borracha', 'regua', 'pincel', 'tinta',
    'computador', 'notebook', 'mouse', 'fone de ouvido', 'microfone', 'caixa de som',
    'televisao', 'impressora', 'pendrive', 'pilha', 'ima', 'lupa', 'binoculo',
    'cadeado', 'cofre', 'mala', 'carteira', 'anel', 'colar', 'chapeu', 'bone',
    'tenis', 'chinelo', 'bota', 'jaqueta', 'gravata', 'cinto', 'bateria', 'piano',
    'violino', 'flauta', 'trompete', 'saxofone', 'pandeiro', 'tambor', 'vela',
  ],
  places: [
    'praia', 'castelo', 'vulcao', 'montanha', 'escorregador', 'fogueira', 'girassol',
    'cachoeira', 'deserto', 'floresta', 'ilha deserta', 'piramide', 'farol',
    'iglu', 'parque de diversoes', 'circo', 'estadio', 'aeroporto', 'ponte',
    'caverna', 'arco iris', 'eclipse', 'lua cheia', 'planeta saturno', 'cidade',
    'escola', 'hospital', 'biblioteca', 'museu', 'cinema', 'teatro', 'restaurante',
    'padaria', 'supermercado', 'shopping', 'farmacia', 'posto de gasolina', 'oficina',
    'fazenda', 'sitio', 'celeiro', 'moinho de vento', 'casa na arvore', 'cabana',
    'barraca de camping', 'hotel', 'arranha ceu', 'igreja', 'templo', 'palacio',
    'torre eiffel', 'cristo redentor', 'muralha da china', 'coliseu', 'estatua da liberdade',
    'piscina', 'academia', 'zoologico', 'aquario', 'jardim botanico', 'praca',
    'cemiterio', 'prisao', 'delegacia', 'quartel', 'porto', 'estacao de trem',
    'metro', 'rodoviaria', 'estrada', 'tunel', 'viaduto', 'barragem', 'pantano',
    'savana', 'tundra', 'geleira', 'iceberg', 'oase', 'canyon', 'penhasco',
    'estacao espacial', 'nave espacial', 'base lunar', 'cidade subaquatica',
  ],
  sports: [
    'futebol', 'basquete', 'volei', 'tenis', 'natacao', 'surfe', 'boxe',
    'corrida', 'xadrez', 'boliche', 'sinuca', 'arco e flecha', 'esgrima',
    'ciclismo', 'patinacao', 'golfe', 'karate', 'capoeira', 'ping pong',
    'videogame', 'fliperama', 'domino', 'baralho', 'dado', 'bola de futebol',
    'futsal', 'handebol', 'rugby', 'futebol americano', 'beisebol', 'hoquei no gelo',
    'polo aquatico', 'remo', 'canoagem', 'vela', 'mergulho', 'saltos ornamentais',
    'ginastica olimpica', 'halterofilismo', 'arremesso de peso', 'salto com vara',
    'salto em distancia', 'maratona', 'triatlo', 'judo', 'jiu jitsu', 'taekwondo',
    'muay thai', 'luta livre', 'mma', 'escalada', 'alpinismo', 'paraquedismo',
    'asa delta', 'esqui', 'snowboard', 'patinacao no gelo', 'kart', 'formula 1',
    'motocross', 'rally', 'hipismo', 'badminton', 'squash', 'criquete', 'dardos',
    'pebolim', 'bocha', 'peteca', 'queimada', 'pique esconde', 'amarelinha',
    'pular corda', 'cabo de guerra', 'bambole', 'ioio', 'piao', 'bolinha de gude',
  ],
  characters: [
    'fantasma', 'robo', 'pirata', 'astronauta', 'unicornio', 'vampiro', 'bruxa',
    'ninja', 'samurai', 'bombeiro', 'medico', 'palhaco', 'mago', 'dragao',
    'sereia', 'extraterrestre', 'zumbi', 'super heroi', 'detetive', 'chef',
    'vaqueiro', 'cavaleiro', 'farao', 'viking', 'policial', 'fada', 'duende',
    'elfo', 'anao', 'ogro', 'troll', 'lobisomem', 'mumia', 'esqueleto', 'golem',
    'centauro', 'minotauro', 'medusa', 'fenix', 'pegaso', 'grifo', 'kraken',
    'papai noel', 'coelhinho da pascoa', 'fada do dente', 'saci perere', 'curupira',
    'boitata', 'cuca', 'iara', 'boto cor de rosa', 'mula sem cabeca', 'principe',
    'princesa', 'rei', 'rainha', 'bobo da corte', 'gladiador', 'espartano',
    'ciborgue', 'mutante', 'cientista maluco', 'vilao', 'ladrao', 'espiao',
    'cacador de tesouros', 'explorador', 'domador', 'malabarista', 'magico',
    'monstro do lago ness', 'pe grande', 'espantalho', 'boneco de neve', 'genio da lampada',
  ],
  games: [
    'minecraft', 'mario', 'sonic', 'pikachu', 'pac man', 'tetris', 'snake',
    'among us', 'fortnite', 'roblox', 'gta', 'zelda', 'kirby', 'donkey kong',
    'mega man', 'street fighter', 'mortal kombat', 'bomberman', 'crash bandicoot',
    'spyro', 'doom', 'quake', 'counter strike', 'valorant', 'league of legends',
    'dota', 'overwatch', 'rocket league', 'fall guys', 'stardew valley', 'terraria',
    'hollow knight', 'cuphead', 'undertale', 'celeste', 'hades', 'dark souls',
    'elden ring', 'skyrim', 'the witcher', 'god of war', 'the last of us',
    'resident evil', 'silent hill', 'metal gear', 'final fantasy', 'pokemon',
    'pokebola', 'creeper', 'enderman', 'espada de diamante', 'bau de tesouro',
    'controle de videogame', 'joystick', 'cartucho', 'console', 'headset gamer',
    'teclado mecanico', 'cadeira gamer', 'chefao final', 'barra de vida',
    'pocao de cura', 'escudo magico', 'portal', 'check point', 'game over',
  ],
  movies: [
    'harry potter', 'star wars', 'sabre de luz', 'darth vader', 'yoda', 'homem aranha',
    'batman', 'superman', 'homem de ferro', 'hulk', 'thor', 'capitao america',
    'mulher maravilha', 'coringa', 'thanos', 'shrek', 'toy story', 'procurando nemo',
    'rei leao', 'frozen', 'monstros sa', 'carros', 'ratatouille', 'wall e',
    'up altas aventuras', 'divertida mente', 'encanto', 'moana', 'kung fu panda',
    'como treinar seu dragao', 'meu malvado favorito', 'minion', 'era do gelo',
    'madagascar', 'bob esponja', 'simpsons', 'scooby doo', 'tom e jerry',
    'pica pau', 'pernalonga', 'mickey', 'pato donald', 'turma da monica',
    'chaves', 'dragon ball', 'naruto', 'one piece', 'attack on titan', 'jurassic park',
    'titanic', 'matrix', 'senhor dos aneis', 'de volta para o futuro', 'tubarao filme',
    'et o extraterrestre', 'indiana jones', 'piratas do caribe', 'avatar', 'godzilla',
    'king kong', 'transformers', 'velozes e furiosos', 'claquete', 'oscar', 'pipoca de cinema',
  ],
  professions: [
    'professor', 'engenheiro', 'arquiteto', 'programador', 'designer', 'advogado',
    'juiz', 'dentista', 'veterinario', 'enfermeiro', 'farmaceutico', 'psicologo',
    'piloto de aviao', 'comissario de bordo', 'motorista', 'caminhoneiro', 'taxista',
    'mecanico', 'eletricista', 'encanador', 'pedreiro', 'carpinteiro', 'pintor',
    'jardineiro', 'fazendeiro', 'pescador', 'padeiro', 'confeiteiro', 'acougueiro',
    'garcom', 'barista', 'bartender', 'cabeleireiro', 'barbeiro', 'maquiador',
    'costureira', 'estilista', 'fotografo', 'cinegrafista', 'jornalista', 'apresentador',
    'ator', 'cantor', 'musico', 'dj', 'dancarino', 'cartunista', 'escultor',
    'escritor', 'bibliotecario', 'cientista', 'astronomo', 'biologo', 'quimico',
    'arqueologo', 'historiador', 'carteiro', 'entregador', 'porteiro', 'seguranca',
    'salva vidas', 'mergulhador', 'soldado', 'capitao de navio', 'prefeito',
  ],
  nature: [
    'sol', 'lua', 'estrela', 'estrela cadente', 'cometa', 'galaxia', 'buraco negro',
    'nuvem', 'chuva', 'tempestade', 'raio', 'trovao', 'tornado', 'furacao', 'tsunami',
    'neve', 'floco de neve', 'granizo', 'neblina', 'vento', 'por do sol', 'nascer do sol',
    'aurora boreal', 'arvore', 'coqueiro', 'pinheiro', 'ipe amarelo', 'bambu', 'cacto',
    'flor', 'rosa', 'margarida', 'tulipa', 'orquidea', 'dente de leao', 'trevo de quatro folhas',
    'folha', 'grama', 'arbusto', 'cogumelo', 'samambaia', 'planta carnivora', 'semente',
    'raiz', 'tronco', 'pedra', 'cristal', 'diamante', 'ouro', 'carvao', 'areia', 'lama',
    'rio', 'lago', 'mar', 'onda', 'correnteza', 'geiser', 'lava', 'fogo', 'fumaca',
    'terremoto', 'avalanche', 'estalactite', 'recife de coral', 'algas marinhas', 'concha',
    'perola', 'ninho', 'teia de aranha', 'colmeia', 'formigueiro', 'casulo',
  ],
};

const ALL_WORDS: readonly string[] = Object.values(WORD_CATEGORIES).flat();
const CATEGORY_LIST: readonly WordCategoryId[] = [
  'all', 'animals', 'food', 'objects', 'places', 'sports', 'characters',
  'games', 'movies', 'professions', 'nature',
];

const PALETTE = [
  '#111827', '#6b7280', '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899',
  '#92400e', '#fde68a', '#ffffff',
];

type DrawTool = 'brush' | 'fill' | 'eraser';

interface GuessEntry {
  id: string;
  userId: string;
  userName: string;
  text: string;
  correct: boolean;
}

interface ScoreRow {
  userId: string;
  name: string;
  points: number;
}

function normalizeWord(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function secureRandomIndex(length: number): number {
  if (length <= 1) return 0;
  const maxUnbiased = Math.floor(0x1_0000_0000 / length) * length;
  const buf = new Uint32Array(1);
  let val: number;
  do {
    crypto.getRandomValues(buf);
    val = buf[0]!;
  } while (val >= maxUnbiased);
  return val % length;
}

function secureRandomIdSuffix(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function pickTwoWords(category: WordCategoryId, exclude?: string): [string, string] {
  const pool = (category === 'all' ? ALL_WORDS : WORD_CATEGORIES[category]).filter((w) => w !== exclude);
  const a = pool[secureRandomIndex(pool.length)] ?? 'capivara';
  const rest = pool.filter((w) => w !== a);
  const b = rest[secureRandomIndex(rest.length)] ?? 'coxinha';
  return [a, b];
}

function maskWord(word: string, revealedIndices: ReadonlySet<number>): string {
  return Array.from(word)
    .map((ch, idx) => {
      if (ch === ' ') return '  ';
      return revealedIndices.has(idx) ? ch : '_';
    })
    .join(' ');
}

export function GarticGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myName = user?.displayName || user?.username || 'Player';

  const isSolo = !session || session.role === 'solo';
  const isSpectator = session?.role === 'spectator';
  const roster = session?.players?.length ? session.players : [{ userId, userName: myName }];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);

  const [category, setCategory] = useState<WordCategoryId>('all');
  const [teamsMode, setTeamsMode] = useState(false);
  const [drawerId, setDrawerId] = useState<string>(() => (isSolo ? userId : (session?.hostId ?? userId)));
  const [drawerName, setDrawerName] = useState<string>(() => (isSolo ? myName : (session?.hostName ?? myName)));
  const [wordChoices, setWordChoices] = useState<[string, string] | null>(() =>
    !isSpectator && (isSolo || session?.role === 'host') ? pickTwoWords('all') : null,
  );
  const [secretWord, setSecretWord] = useState<string>('');
  const [revealedIndices, setRevealedIndices] = useState<number[]>([]);
  const [wordHint, setWordHint] = useState<string>('');

  const [tool, setTool] = useState<DrawTool>('brush');
  const [brushColor, setBrushColor] = useState<string>('#111827');
  const [brushSize, setBrushSize] = useState<number>(6);
  const [penActive, setPenActive] = useState(false);

  const [guessInput, setGuessInput] = useState<string>('');
  const [guesses, setGuesses] = useState<GuessEntry[]>([]);
  const [solvedBy, setSolvedBy] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, ScoreRow>>(() => ({
    [userId]: { userId, name: myName, points: 0 },
  }));

  const isDrawer = !isSpectator && (isSolo || drawerId === userId);
  const choosingWord = isDrawer && wordChoices !== null;

  const pushUndoSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    undoStackRef.current = [...undoStackRef.current.slice(-14), snap];
  }, []);

  const clearCanvasLocal = useCallback(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    undoStackRef.current = [];
  }, []);

  const drawSegment = useCallback(
    (x0: number, y0: number, x1: number, y1: number, color: string, size: number) => {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    },
    [],
  );

  useEffect(() => {
    clearCanvasLocal();
  }, [clearCanvasLocal]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'gartic') return;
      const p = msg.payload;
      if (p.kind === 'stroke') {
        const { x0, y0, x1, y1, color, size } = p;
        if (
          typeof x0 === 'number' && typeof y0 === 'number' &&
          typeof x1 === 'number' && typeof y1 === 'number' &&
          typeof color === 'string' && typeof size === 'number'
        ) {
          drawSegment(x0, y0, x1, y1, color, size);
        }
      } else if (p.kind === 'fill') {
        const { x, y, color } = p;
        const ctx = canvasRef.current?.getContext('2d');
        if (ctx && typeof x === 'number' && typeof y === 'number' && typeof color === 'string') {
          floodFillCanvas(ctx, x, y, color);
        }
      } else if (p.kind === 'clear') {
        clearCanvasLocal();
      } else if (p.kind === 'hint' && typeof p.hint === 'string') {
        setWordHint(p.hint);
      } else if (p.kind === 'round') {
        if (typeof p.drawerId === 'string' && typeof p.drawerName === 'string') {
          setDrawerId(p.drawerId);
          setDrawerName(p.drawerName);
          setWordChoices(null);
          setWordHint(typeof p.hint === 'string' ? p.hint : '');
          setRevealedIndices([]);
          setSolvedBy(null);
          setGuesses([]);
          clearCanvasLocal();
        }
      } else if (p.kind === 'guess') {
        const text = typeof p.text === 'string' ? p.text : '';
        const gUserId = typeof p.userId === 'string' ? p.userId : msg.senderId;
        const gUserName = typeof p.userName === 'string' ? p.userName : 'Player';
        if (!text) return;

        setSecretWord((curWord) => {
          const correct = Boolean(curWord) && isDrawer && !solvedBy && normalizeWord(text) === normalizeWord(curWord);
          setGuesses((prev) => [
            ...prev.slice(-30),
            { id: `${Date.now()}-${secureRandomIdSuffix()}`, userId: gUserId, userName: gUserName, text, correct },
          ]);
          if (correct) {
            setSolvedBy(gUserName);
            setScores((prev) => ({
              ...prev,
              [gUserId]: { userId: gUserId, name: gUserName, points: (prev[gUserId]?.points ?? 0) + 10 },
              [userId]: { userId, name: myName, points: (prev[userId]?.points ?? 0) + 5 },
            }));
            sendMove({ kind: 'solved', winnerId: gUserId, winnerName: gUserName, word: curWord }, userId);
          }
          return curWord;
        });
      } else if (p.kind === 'solved') {
        const winnerName = typeof p.winnerName === 'string' ? p.winnerName : '';
        const winnerId = typeof p.winnerId === 'string' ? p.winnerId : '';
        const word = typeof p.word === 'string' ? p.word : '';
        setSolvedBy(winnerName);
        if (word) setWordHint(word);
        if (winnerId && winnerName) {
          setScores((prev) => ({
            ...prev,
            [winnerId]: { userId: winnerId, name: winnerName, points: (prev[winnerId]?.points ?? 0) + 10 },
          }));
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'gartic') return;
      clearCanvasLocal();
      setGuesses([]);
      setSolvedBy(null);
      setRevealedIndices([]);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [clearCanvasLocal, drawSegment, isDrawer, myName, sendMove, solvedBy, userId]);

  const handleChooseWord = (chosen: string) => {
    setSecretWord(chosen);
    setWordChoices(null);
    setRevealedIndices([]);
    const masked = maskWord(chosen, new Set());
    setWordHint(masked);
    setSolvedBy(null);
    setGuesses([]);
    clearCanvasLocal();
    setDrawerId(userId);
    setDrawerName(myName);
    if (!isSolo) {
      sendReset(userId);
      sendMove({ kind: 'round', drawerId: userId, drawerName: myName, hint: masked, wordLen: chosen.length }, userId);
    }
  };

  const handleStartNewRoundChoice = (nextCat: WordCategoryId = category) => {
    setCategory(nextCat);
    setDrawerId(userId);
    setDrawerName(myName);
    setSolvedBy(null);
    setGuesses([]);
    clearCanvasLocal();
    setWordChoices(pickTwoWords(nextCat, secretWord));
  };

  const getCanvasPoint = (e: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer || choosingWord) return;
    if (e.pointerType === 'pen') setPenActive(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);

    if (tool === 'fill') {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      pushUndoSnapshot();
      floodFillCanvas(ctx, pt.x, pt.y, brushColor);
      if (!isSolo) {
        sendMove({ kind: 'fill', x: Math.round(pt.x), y: Math.round(pt.y), color: brushColor }, userId);
      }
      return;
    }

    pushUndoSnapshot();
    drawingRef.current = true;
    lastPtRef.current = pt;
    const strokeColor = tool === 'eraser' ? '#ffffff' : brushColor;
    const effSize = computeEffectiveBrushSize(
      tool === 'eraser' ? brushSize * 2 : brushSize,
      e.pointerType,
      e.pressure,
    );
    drawSegment(pt.x, pt.y, pt.x + 0.1, pt.y + 0.1, strokeColor, effSize);
    if (!isSolo) {
      sendMove(
        { kind: 'stroke', x0: pt.x, y0: pt.y, x1: pt.x + 0.1, y1: pt.y + 0.1, color: strokeColor, size: effSize },
        userId,
      );
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer || choosingWord || !drawingRef.current || !lastPtRef.current) return;
    const nativeEvt = e.nativeEvent as PointerEvent;
    const samples = typeof nativeEvt.getCoalescedEvents === 'function'
      ? nativeEvt.getCoalescedEvents()
      : [nativeEvt];
    const eventsToProcess = samples.length > 0 ? samples : [nativeEvt];
    const strokeColor = tool === 'eraser' ? '#ffffff' : brushColor;

    for (const sample of eventsToProcess) {
      const pt = getCanvasPoint(sample);
      const prev = lastPtRef.current;
      if (!prev) {
        lastPtRef.current = pt;
        continue;
      }
      const effSize = computeEffectiveBrushSize(
        tool === 'eraser' ? brushSize * 2 : brushSize,
        sample.pointerType || e.pointerType,
        sample.pressure ?? e.pressure,
      );
      drawSegment(prev.x, prev.y, pt.x, pt.y, strokeColor, effSize);
      if (!isSolo) {
        sendMove(
          { kind: 'stroke', x0: prev.x, y0: prev.y, x1: pt.x, y1: pt.y, color: strokeColor, size: effSize },
          userId,
        );
      }
      lastPtRef.current = pt;
    }
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleUndo = () => {
    if (!isDrawer || choosingWord) return;
    const ctx = canvasRef.current?.getContext('2d');
    const prev = undoStackRef.current.pop();
    if (ctx && prev) ctx.putImageData(prev, 0, 0);
  };

  const handleClear = () => {
    if (!isDrawer || choosingWord) return;
    pushUndoSnapshot();
    clearCanvasLocal();
    if (!isSolo) sendMove({ kind: 'clear' }, userId);
  };

  const letterIndices = Array.from(secretWord)
    .map((ch, i) => (ch !== ' ' ? i : -1))
    .filter((i) => i >= 0);
  const maxHints = Math.max(1, Math.floor(letterIndices.length / 2));
  const canGiveHint = isDrawer && !choosingWord && Boolean(secretWord) && !solvedBy && revealedIndices.length < maxHints;

  const handleGiveHint = () => {
    if (!canGiveHint) return;
    const hidden = letterIndices.filter((i) => !revealedIndices.includes(i));
    if (hidden.length === 0) return;
    const pick = hidden[secureRandomIndex(hidden.length)];
    if (pick === undefined) return;
    const nextRevealed = [...revealedIndices, pick];
    const nextHint = maskWord(secretWord, new Set(nextRevealed));
    setRevealedIndices(nextRevealed);
    setWordHint(nextHint);
    if (!isSolo) {
      sendMove({ kind: 'hint', hint: nextHint }, userId);
    }
  };

  const handleSendGuess = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = guessInput.trim();
    if (!trimmed || isDrawer || isSpectator) return;
    setGuessInput('');
    setGuesses((prev) => [
      ...prev.slice(-30),
      { id: `${Date.now()}-${secureRandomIdSuffix()}`, userId, userName: myName, text: trimmed, correct: false },
    ]);
    if (!isSolo) {
      sendMove({ kind: 'guess', text: trimmed, userId, userName: myName }, userId);
    }
  };

  const scoreList = Object.values(scores).sort((a, b) => b.points - a.points);

  return (
    <div className="flex flex-col gap-3 py-1 w-full max-w-[1280px]">
      {/* Drawer card + word / hint + Give Hint + Next Round (single clean button!) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PlayerAvatarCard
          userId={drawerId}
          name={drawerName}
          active
          className="flex-1 min-w-[220px]"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-accent-primary text-[9px] flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              🎨
            </span>
          }
          subtitle={
            penActive
              ? `${t('activities.gartic.drawingNow')} · ${t('activities.gartic.tabletActive')}`
              : t('activities.gartic.drawingNow')
          }
          trailing={
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-txt-tertiary">
                {isDrawer ? t('activities.gartic.yourWord') : t('activities.gartic.guessWord')}
              </div>
              <div className="text-base font-black tracking-widest text-accent-amber uppercase">
                {choosingWord
                  ? t('activities.gartic.choosingWord')
                  : isDrawer
                    ? secretWord
                    : (wordHint || '_ _ _ _ _')}
              </div>
            </div>
          }
        />

        {!isSpectator && (
          <div className="flex flex-wrap items-center gap-1.5">
            {!isDrawer && (
              <button
                type="button"
                onClick={() => handleStartNewRoundChoice(category)}
                className="px-3 py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
              >
                {t('activities.gartic.takeTurn')}
              </button>
            )}
            {isDrawer && !choosingWord && (
              <>
                <button
                  type="button"
                  disabled={!canGiveHint}
                  onClick={handleGiveHint}
                  className="px-3 py-2 rounded-xl bg-accent-amber/20 hover:bg-accent-amber/30 disabled:opacity-40 border border-accent-amber/50 text-accent-amber text-xs font-semibold transition-colors"
                >
                  {t('activities.gartic.giveHint', { left: Math.max(0, maxHints - revealedIndices.length) })}
                </button>
                <button
                  type="button"
                  onClick={() => handleStartNewRoundChoice(category)}
                  className="px-3 py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
                >
                  {t('activities.gartic.nextRound')}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {solvedBy && (
        <div className="px-3 py-2 rounded-xl bg-status-online/15 border border-status-online/40 text-xs font-semibold text-status-online text-center">
          {t('activities.gartic.solvedBanner', { name: solvedBy, word: isDrawer ? secretWord : wordHint })}
        </div>
      )}

      {/* Main layout: Huge Canvas (920x620) + Guess chat */}
      <div className="grid grid-cols-1 desktop:grid-cols-[1fr_290px] gap-4">
        <div className="space-y-2.5">
          <div className="relative rounded-xl overflow-hidden border-2 border-white/15 bg-white shadow-2xl">
            <canvas
              ref={canvasRef}
              width={920}
              height={620}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              style={{ touchAction: 'none' }}
              className={`w-full h-auto block select-none ${
                isDrawer && !choosingWord ? (tool === 'fill' ? 'cursor-cell' : 'cursor-crosshair') : 'cursor-default'
              }`}
            />

            {/* Choose 1 of 2 words overlay + category selector */}
            {choosingWord && wordChoices && (
              <div className="absolute inset-0 bg-surface-base/95 backdrop-blur-sm flex flex-col items-center justify-center gap-4 p-6 text-center">
                <div className="space-y-1">
                  <div className="text-base font-bold text-txt-primary">
                    {t('activities.gartic.pickOneWord')}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                    {CATEGORY_LIST.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => handleStartNewRoundChoice(cat)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                          category === cat
                            ? 'bg-accent-primary text-white border-accent-primary'
                            : 'bg-surface-channel text-txt-secondary border-white/[0.08] hover:text-txt-primary'
                        }`}
                      >
                        {t(`activities.gartic.categories.${cat}`)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 w-full max-w-md">
                  {wordChoices.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => handleChooseWord(w)}
                      className="px-5 py-4 rounded-xl bg-accent-primary/15 hover:bg-accent-primary border-2 border-accent-primary/60 hover:border-accent-primary text-txt-primary hover:text-white text-lg font-extrabold uppercase tracking-wide transition-all shadow-lg"
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {isDrawer && !choosingWord && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-surface-base/85 border border-white/[0.08]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setTool('brush')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    tool === 'brush'
                      ? 'bg-accent-primary text-white border-accent-primary'
                      : 'bg-surface-channel text-txt-secondary border-white/[0.08] hover:text-txt-primary'
                  }`}
                >
                  {t('activities.gartic.toolBrush')}
                </button>
                <button
                  type="button"
                  onClick={() => setTool('fill')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    tool === 'fill'
                      ? 'bg-accent-primary text-white border-accent-primary'
                      : 'bg-surface-channel text-txt-secondary border-white/[0.08] hover:text-txt-primary'
                  }`}
                >
                  {t('activities.gartic.toolFill')}
                </button>
                <button
                  type="button"
                  onClick={() => setTool('eraser')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    tool === 'eraser'
                      ? 'bg-accent-primary text-white border-accent-primary'
                      : 'bg-surface-channel text-txt-secondary border-white/[0.08] hover:text-txt-primary'
                  }`}
                >
                  {t('activities.gartic.toolEraser')}
                </button>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setBrushColor(c);
                      if (tool === 'eraser') setTool('brush');
                    }}
                    className={`w-5 h-5 rounded-full border-2 transition-transform ${
                      brushColor === c && tool !== 'eraser'
                        ? 'scale-125 border-accent-primary'
                        : 'border-white/25'
                    }`}
                    style={{ backgroundColor: c }}
                    aria-label={c}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {[3, 6, 12, 22].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setBrushSize(sz)}
                    className={`w-7 h-7 rounded-md flex items-center justify-center border ${
                      brushSize === sz ? 'bg-accent-primary/25 border-accent-primary' : 'border-white/10'
                    }`}
                  >
                    <span
                      className="rounded-full bg-txt-primary"
                      style={{ width: Math.min(16, sz + 2), height: Math.min(16, sz + 2) }}
                    />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleUndo}
                  className="px-2 py-1.5 rounded-md bg-surface-channel hover:bg-interactive-hover text-[11px] text-txt-secondary hover:text-txt-primary border border-white/[0.08]"
                >
                  {t('activities.gartic.undo')}
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-2 py-1.5 rounded-md bg-surface-channel hover:bg-interactive-hover text-[11px] text-txt-secondary hover:text-txt-primary border border-white/[0.08]"
                >
                  {t('activities.gartic.clear')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Guesses + Scoreboard */}
        <div className="flex flex-col rounded-xl bg-surface-base/75 border border-white/[0.08] overflow-hidden h-[580px]">
          <div className="px-3 py-2 border-b border-white/[0.06] text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('activities.gartic.guesses')}
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 text-xs">
            {guesses.length === 0 ? (
              <div className="text-txt-tertiary text-[11px] text-center py-4">
                {isDrawer ? t('activities.gartic.waitingGuesses') : t('activities.gartic.typeGuessHint')}
              </div>
            ) : (
              guesses.map((g) => (
                <div
                  key={g.id}
                  className={`px-2 py-1 rounded-lg ${
                    g.correct ? 'bg-status-online/15 text-status-online font-semibold' : 'bg-surface-channel/70 text-txt-primary'
                  }`}
                >
                  <span className="font-semibold text-accent-primary mr-1">{g.userName}:</span>
                  <span>{g.correct ? t('activities.gartic.gotIt') : g.text}</span>
                </div>
              ))
            )}
          </div>
          {!isDrawer && !isSpectator && (
            <form onSubmit={handleSendGuess} className="p-2 border-t border-white/[0.06] flex gap-1.5">
              <input
                type="text"
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value)}
                placeholder={t('activities.gartic.guessPlaceholder')}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-channel border border-white/[0.08] text-xs text-txt-primary focus:outline-none focus:border-accent-primary"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 rounded-lg bg-accent-primary text-white text-xs font-semibold"
              >
                {t('activities.gartic.send')}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Scoreboard & Room Roster with avatars + optional Teams A vs B */}
      <div className="space-y-2">
        {!isSolo && roster.length >= 4 && (
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              {teamsMode && (
                <>
                  <span className="font-bold text-accent-primary">
                    {t('activities.teamScore', {
                      team: 'A',
                      score: roster
                        .filter((_, i) => i % 2 === 0)
                        .reduce((s, p) => s + (scores[p.userId]?.points ?? 0), 0),
                    })}
                  </span>
                  <span className="font-bold text-accent-amber">
                    {t('activities.teamScore', {
                      team: 'B',
                      score: roster
                        .filter((_, i) => i % 2 === 1)
                        .reduce((s, p) => s + (scores[p.userId]?.points ?? 0), 0),
                    })}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setTeamsMode((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                teamsMode
                  ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                  : 'bg-surface-base border-white/[0.08] text-txt-secondary'
              }`}
            >
              {teamsMode ? t('activities.modeTeams') : t('activities.modeFreeForAll')}
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {roster.map((p, idx) => {
            const pts = scores[p.userId]?.points ?? 0;
            const team = idx % 2 === 0 ? 'A' : 'B';
            return (
              <PlayerAvatarCard
                key={p.userId}
                userId={p.userId}
                name={p.userName}
                active={p.userId === drawerId}
                className="py-1.5 px-2.5"
                roleBadge={
                  teamsMode ? (
                    <span
                      className={`w-4 h-4 rounded-full text-[9px] font-black flex items-center justify-center ring-2 ring-surface-channel ${
                        team === 'A' ? 'bg-accent-primary text-white' : 'bg-accent-amber text-zinc-950'
                      }`}
                    >
                      {team}
                    </span>
                  ) : undefined
                }
                trailing={<span className="text-xs font-bold text-accent-amber tabular-nums">{pts}</span>}
              />
            );
          })}
          {scoreList
            .filter((row) => !roster.some((p) => p.userId === row.userId))
            .map((row) => (
              <PlayerAvatarCard
                key={row.userId}
                userId={row.userId}
                name={row.name}
                className="py-1.5 px-2.5"
                trailing={<span className="text-xs font-bold text-accent-amber tabular-nums">{row.points}</span>}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
