const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const { MercadoPagoConfig, Preference } = require('mercadopago');

const app = express();

/* =========================
   CONFIGURAÇÕES
========================= */

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || 'https://barbeariadeg.com.br';
const JWT_SECRET = 'salaodegra_jwt_secret_key_2026';
const ADMIN_PASSWORD_HASH = bcrypt.hashSync('claudemir@2026', 10);

/* =========================
   MERCADO PAGO
========================= */

const client = new MercadoPagoConfig({
  accessToken: 'APP_USR-4525072721072608-032614-0ed3a4e55b31bfa4733dc69a8e331133-611570669'
});

/* =========================
   MIDDLEWARES
========================= */

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

/* =========================
   DATABASE (CORRIGIDO)
========================= */

const db = new sqlite3.Database('./barbearia.db');

db.serialize(() => {
  // Tabela agendamentos – usando template literal com crase correta
  db.run(`
    CREATE TABLE IF NOT EXISTS agendamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT,
      telefone TEXT,
      servico TEXT,
      data TEXT,
      horario TEXT,
      criado TEXT
    )
  `);

  // Tabela assinaturas
  db.run(`
    CREATE TABLE IF NOT EXISTS assinaturas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT,
      telefone TEXT,
      plano TEXT,
      senha TEXT,
      criado TEXT,
      status TEXT,
      pagamento_id TEXT
    )
  `);
});

/* =========================
   FUNÇÕES
========================= */

function gerarSenha() {
  return Math.floor(10000 + Math.random() * 90000).toString();
}

/* =========================
   AGENDAMENTOS
========================= */

app.post('/api/agendamentos', (req, res) => {
  const { nome, telefone, servico, data, horario, criado } = req.body;

  if (!nome || !telefone || !servico || !data || !horario) {
    return res.status(400).json({ erro: 'Campos obrigatórios' });
  }

  const stmt = db.prepare(`
    INSERT INTO agendamentos (nome, telefone, servico, data, horario, criado)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    nome,
    telefone,
    servico,
    data,
    horario,
    criado || new Date().toLocaleString('pt-BR'),
    function(err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ erro: 'Erro ao salvar' });
      }
      res.status(201).json({ id: this.lastID });
    }
  );
  stmt.finalize();
});

/* =========================
   PAGAMENTOS
========================= */

app.post('/api/create-preference', async (req, res) => {
  try {
    const { plano, preco, nome, telefone } = req.body;

    if (!plano || !preco || !nome || !telefone) {
      return res.status(400).json({ erro: 'Dados incompletos' });
    }

    const senha = gerarSenha();
    const criado = new Date().toLocaleString('pt-BR');

    const stmt = db.prepare(`
      INSERT INTO assinaturas (nome, telefone, plano, senha, criado, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    stmt.run(nome, telefone, plano, senha, criado, 'pendente', function(err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ erro: 'Erro ao criar assinatura' });
      }

      const assinaturaId = this.lastID;

      const body = {
        items: [
          {
            title: `Plano ${plano} - Barbearia Deg`,
            quantity: 1,
            currency_id: 'BRL',
            unit_price: parseFloat(preco)
          }
        ],
        payer: {
          name: nome,
          phone: { number: telefone.replace(/\D/g, '') }
        },
        back_urls: {
          success: `${BASE_URL}/payment-success?external_reference=${assinaturaId}`,
          failure: `${BASE_URL}/payment-failure`,
          pending: `${BASE_URL}/payment-pending`
        },
        external_reference: assinaturaId.toString(),
        notification_url: `${BASE_URL}/webhook`
      };

      const preference = new Preference(client);
      preference.create({ body })
        .then(response => res.json({ init_point: response.init_point }))
        .catch(error => {
          console.error(error);
          res.status(500).json({ erro: 'Erro Mercado Pago' });
        });
    });
    stmt.finalize();
  } catch (error) {
    console.error(error);
    res.status(500).json({ erro: 'Erro interno' });
  }
});

/* =========================
   WEBHOOK
========================= */

app.post('/webhook', express.json(), (req, res) => {
  const { type, data } = req.body;
  if (type === 'payment') {
    console.log('Webhook recebido:', data);
  }
  res.sendStatus(200);
});

/* =========================
   PAGAMENTO APROVADO
========================= */

app.get('/payment-success', (req, res) => {
  const { external_reference } = req.query;

  if (!external_reference) {
    return res.send(`<h1>Pagamento confirmado!</h1><a href="/">Voltar</a>`);
  }

  db.get(`SELECT senha, plano FROM assinaturas WHERE id = ?`, [external_reference], (err, row) => {
    if (err) console.error(err);

    if (!row) {
      return res.send(`<h1>Pagamento confirmado!</h1><a href="/">Voltar</a>`);
    }

    res.send(`
      <html>
        <body style="background:#0A0A0A; color:#F5F5F0; font-family:sans-serif; text-align:center; padding:2rem;">
          <h1 style="color:#C9A84C">✅ Pagamento Aprovado!</h1>
          <p>Plano: ${row.plano}</p>
          <div style="background:#1A1A1A; padding:2rem; border:2px solid #C9A84C; display:inline-block; margin:2rem 0;">
            <p>Sua senha:</p>
            <h2 style="font-size:3rem; letter-spacing:8px;">${row.senha}</h2>
          </div>
          <br>
          <a href="/" style="color:#C9A84C">Voltar ao site</a>
        </body>
      </html>
    `);
  });
});

app.get('/payment-failure', (req, res) => {
  res.send(`<h1>Pagamento falhou.</h1><a href="/">Voltar</a>`);
});

app.get('/payment-pending', (req, res) => {
  res.send(`<h1>Pagamento pendente.</h1><a href="/">Voltar</a>`);
});

/* =========================
   AUTH
========================= */

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ erro: 'Token não fornecido' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ erro: 'Token inválido' });
    req.user = user;
    next();
  });
};

/* =========================
   LOGIN ADMIN
========================= */

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (!password) return res.status(400).json({ erro: 'Senha necessária' });

  if (bcrypt.compareSync(password, ADMIN_PASSWORD_HASH)) {
    const token = jwt.sign({ role: 'admin' }, JWT_SECRET, { expiresIn: '8h' });
    return res.json({ token });
  }
  res.status(401).json({ erro: 'Senha incorreta' });
});

/* =========================
   ADMIN ROTAS
========================= */

app.get('/api/agendamentos', authenticateToken, (req, res) => {
  db.all('SELECT * FROM agendamentos ORDER BY id DESC', [], (err, rows) => {
    if (err) return res.status(500).json({ erro: 'Erro' });
    res.json(rows);
  });
});

app.get('/api/assinaturas', authenticateToken, (req, res) => {
  db.all('SELECT * FROM assinaturas ORDER BY id DESC', [], (err, rows) => {
    if (err) return res.status(500).json({ erro: 'Erro' });
    res.json(rows);
  });
});

/* =========================
   DASHBOARD
========================= */

app.get('/api/dashboard', authenticateToken, (req, res) => {
  db.get('SELECT COUNT(*) as totalAgendamentos FROM agendamentos', [], (err, ag) => {
    if (err) return res.status(500).json({ erro: 'Erro' });

    db.get('SELECT COUNT(*) as totalAssinaturas FROM assinaturas', [], (err2, as) => {
      if (err2) return res.status(500).json({ erro: 'Erro' });

      db.all('SELECT telefone FROM agendamentos UNION SELECT telefone FROM assinaturas', [], (err3, cli) => {
        const clientesUnicos = cli ? cli.length : 0;

        db.all('SELECT plano FROM assinaturas WHERE status = "aprovado"', [], (err4, planos) => {
          const values = { BASIC: 49.9, PREMIUM: 79.9, BLACK: 110 };
          let faturamento = 0;
          if (planos) {
            planos.forEach(p => {
              faturamento += values[p.plano] || 0;
            });
          }

          res.json({
            totalAgendamentos: ag.totalAgendamentos,
            totalAssinaturas: as.totalAssinaturas,
            clientesUnicos,
            faturamento
          });
        });
      });
    });
  });
});

/* =========================
   SERVIDOR
========================= */

app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  console.log(`🌐 Site: ${BASE_URL}`);
  console.log(`🔐 Admin ativo`);
});