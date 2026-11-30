/* Manual RLS harness. It performs no network operation until a button is clicked. */
"use strict";

const TABLE = "gestor_backups";
const FIXTURE_PREFIX = "rls-test-";
const state = {
  clients: { A: null, B: null, anon: null },
  sessions: { A: null, B: null },
  fixtures: { A: null, B: null },
  plannedFixtureEmails: { A: null, B: null },
  pendingWrite: null,
  crossUpdateAttempted: false,
  crossUpdateBaseline: null,
  crossUpdateOutcome: null
};

const byId = id => document.getElementById(id);

function addResult(title, expected, received, passed) {
  const item = document.createElement("li");
  const status = typeof passed === "string" ? passed : passed ? "APROVADO" : "REVISAR";
  item.textContent = `${status} — ${title}. Esperado: ${expected}. Recebido: ${received}.`;
  byId("results").prepend(item);
}

function safeError(error) {
  const code = error?.code || error?.status || "sem código";
  return `${code}: erro retornado pelo Supabase (mensagem omitida para evitar expor detalhes ou tokens).`;
}

function classifyError(error, context = "database") {
  const code = String(error?.code || "");
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  if (code === "42501" || status === 403) return "ACESSO NEGADO — PERMISSÃO/RLS";
  if (code === "23505") return "INCONCLUSIVO — CONFLITO DE CHAVE/UNICIDADE";
  if (error instanceof TypeError || /failed to fetch|network|connection|timeout|load failed/i.test(message)) {
    return "ERRO DE CONEXÃO";
  }
  if (context === "auth" || ["400", "401", "invalid_credentials", "email_not_confirmed", "user_banned"].includes(code) || status === 401) {
    return "ERRO DE AUTENTICAÇÃO";
  }
  return "ERRO NÃO CLASSIFICADO";
}

function classifyRemoteReadError(error) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  if (code === "42501" || status === 403) return "ACESSO NEGADO POR PERMISSÃO/RLS";
  if (status === 401 || ["PGRST301", "INVALID_TOKEN", "TOKEN_EXPIRED", "JWT_EXPIRED"].includes(code)
    || /unauthorized|authentication|jwt|token expired/i.test(message)) {
    return "ERRO DE AUTENTICAÇÃO REMOTA";
  }
  if (error instanceof TypeError || error?.name === "AbortError"
    || /failed to fetch|network|connection|timeout|load failed/i.test(message)) {
    return "ERRO DE CONEXÃO";
  }
  return "ERRO REMOTO NÃO CLASSIFICADO";
}

class LocalSessionError extends Error {
  constructor(account, missing) {
    const description = missing === "user"
      ? "usuário ou UUID da sessão ausente"
      : "access_token da sessão ausente";
    super(`Sessão local de ${account} inválida: ${description}.`);
    this.name = "LocalSessionError";
    this.code = missing === "user" ? "LOCAL_SESSION_USER_MISSING" : "LOCAL_SESSION_ACCESS_TOKEN_MISSING";
  }
}

function classifyRows(rows) {
  const count = rows?.length || 0;
  return count === 0 ? "SUCESSO — ZERO LINHAS" : `SUCESSO — ${count} LINHA(S)`;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}

function sessionFor(account) {
  const session = state.sessions[account];
  if (!session?.user?.id) throw new LocalSessionError(account, "user");
  if (!session.access_token) throw new LocalSessionError(account, "access_token");
  return session;
}

function updateControls() {
  for (const account of ["A", "B"]) {
    const signedIn = Boolean(state.sessions[account]?.user?.id);
    byId(`status-${account.toLowerCase()}`).textContent = signedIn
      ? `Autenticada. UUID: ${state.sessions[account].user.id}`
      : `Conta ${account} sem sessão.`;
    byId(`logout-${account.toLowerCase()}`).disabled = !signedIn;
    byId(`read-own-${account.toLowerCase()}`).disabled = !signedIn;
    byId(`insert-${account.toLowerCase()}`).disabled = !signedIn;
    byId(`update-own-${account.toLowerCase()}`).disabled = !signedIn
      || state.fixtures[account]?.user_id !== state.sessions[account]?.user?.id;
  }
  const bothSignedIn = Boolean(state.sessions.A?.user?.id && state.sessions.B?.user?.id);
  byId("read-b-as-a").disabled = !bothSignedIn;
  byId("read-a-as-b").disabled = !bothSignedIn;
  byId("insert-b-as-a").disabled = !bothSignedIn;
  const fixtureBOwnedByCurrentSession = state.fixtures.B?.user_id === state.sessions.B?.user?.id;
  byId("update-b-as-a").disabled = !bothSignedIn || !fixtureBOwnedByCurrentSession;
  byId("verify-b").disabled = !fixtureBOwnedByCurrentSession || !state.crossUpdateAttempted;
}

function createClients() {
  const url = byId("project-url").value.trim();
  const key = byId("publishable-key").value.trim();
  if (!url || !key || !window.supabase?.createClient) {
    byId("client-status").textContent = "Informe URL e chave publicável; confirme que a biblioteca Supabase foi carregada.";
    return;
  }
  if (!key.startsWith("sb_publishable_")) {
    byId("client-status").textContent = "Chave recusada: informe a chave sb_publishable_ do projeto; service_role não é aceita.";
    byId("publishable-key").value = "";
    return;
  }
  const clientOptions = storageKey => ({
    auth: {
      storageKey,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
  state.clients.A = window.supabase.createClient(url, key, clientOptions("gestor-facil-rls-harness-account-a"));
  state.clients.B = window.supabase.createClient(url, key, clientOptions("gestor-facil-rls-harness-account-b"));
  state.clients.anon = window.supabase.createClient(url, key, clientOptions("gestor-facil-rls-harness-anonymous"));
  byId("publishable-key").value = "";
  byId("client-status").textContent = "Clientes A, B e anônimo preparados; sem sessões e sem consultas.";
  for (const id of ["login-a", "login-b", "anon-select", "anon-insert", "anon-update"]) byId(id).disabled = false;
  updateControls();
}

async function login(account) {
  const client = state.clients[account];
  const suffix = account.toLowerCase();
  if (!client) return addResult(`Login ${account}`, "cliente configurado", "clientes ainda não preparados", false);
  const email = byId(`email-${suffix}`).value.trim();
  const passwordInput = byId(`password-${suffix}`);
  const password = passwordInput.value;
  passwordInput.value = "";
  if (!email || !password) return addResult(`Login ${account}`, "credenciais inseridas localmente", "e-mail ou senha ausente", false);
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    state.sessions[account] = data.session;
    addResult(`Login ${account}`, "sessão Auth válida somente no cliente próprio", `UUID ${data.session?.user?.id || "ausente"}`,
      Boolean(data.session?.user?.id && data.session?.access_token));
  } catch (error) {
    state.sessions[account] = null;
    addResult(`Login ${account}`, "autenticação aceita pelo Supabase", safeError(error), classifyError(error, "auth"));
  } finally {
    passwordInput.value = "";
    updateControls();
  }
}

async function logout(account) {
  const client = state.clients[account];
  if (!client || !state.sessions[account]) return;
  try {
    const { error } = await client.auth.signOut();
    if (error) throw error;
    state.sessions[account] = null;
    addResult(`Logout ${account}`, "somente sessão desta conta encerrada", "logout concluído", true);
  } catch (error) {
    addResult(`Logout ${account}`, "somente sessão desta conta encerrada", safeError(error), classifyError(error, "auth"));
  }
  updateControls();
}

function fixtureEmail(account, reserveForOwnInsert = true) {
  const ownerId = state.sessions[account]?.user?.id;
  const confirmed = state.fixtures[account];
  if (reserveForOwnInsert && confirmed?.user_id === ownerId) return confirmed.email;
  if (!reserveForOwnInsert) {
    return `${FIXTURE_PREFIX}${account.toLowerCase()}-${crypto.randomUUID()}@example.invalid`;
  }
  if (!state.plannedFixtureEmails[account]) {
    state.plannedFixtureEmails[account] = `${FIXTURE_PREFIX}${account.toLowerCase()}-${crypto.randomUUID()}@example.invalid`;
  }
  return state.plannedFixtureEmails[account];
}

function fixturePayload(account, reserveForOwnInsert = true) {
  const session = sessionFor(account);
  return {
    user_id: session.user.id,
    email: fixtureEmail(account, reserveForOwnInsert),
    dados: {
      __rls_harness_fixture: true,
      fixture_id: crypto.randomUUID(),
      account: account,
      description: "Dados inteiramente fictícios para teste RLS; não correspondem a usuário ou cliente real."
    },
    atualizado_em: new Date().toISOString()
  };
}

function displayWritePreview(title, operation, payload, run) {
  state.pendingWrite = { title, operation, payload, run };
  byId("write-preview-title").textContent = `${operation}: ${title}`;
  byId("write-preview-payload").textContent = JSON.stringify(payload, null, 2);
  byId("write-confirm").disabled = false;
  byId("write-preview").hidden = false;
  byId("write-preview-empty").hidden = true;
  byId("write-preview").scrollIntoView({ behavior: "smooth", block: "start" });
}

function clearWritePreview() {
  state.pendingWrite = null;
  byId("write-confirm").disabled = true;
  byId("write-preview").hidden = true;
  byId("write-preview-payload").textContent = "";
  byId("write-preview-empty").hidden = false;
}

function prepareInsert(account, ownerAccount = account) {
  try {
    const session = sessionFor(account);
    const isOwnInsert = ownerAccount === account;
    const payload = fixturePayload(ownerAccount, isOwnInsert);
    const testAccount = ownerAccount;
    displayWritePreview(`inserção de fixture ${testAccount}`, "INSERT — confirmação manual necessária", payload, async () => {
      const { data, error } = await state.clients[account]
        .from(TABLE).insert(payload).select("user_id, email, dados").maybeSingle();
      if (error) {
        const denied = error.code === "42501" || error.status === 403;
        let resultStatus = classifyError(error);
        if (ownerAccount !== account && denied) resultStatus = "APROVADO — ACESSO CRUZADO BLOQUEADO POR RLS";
        else if (ownerAccount !== account && error.code !== "23505") resultStatus = `INCONCLUSIVO — ${classifyError(error)}`;
        addResult(`INSERT ${account} para ${testAccount}`, "conta só insere user_id próprio", safeError(error), resultStatus);
        updateControls();
        return;
      }
      const confirmedOwnFixture = isOwnInsert
        && data?.user_id === session.user.id
        && data.email === payload.email
        && data.dados?.__rls_harness_fixture === true
        && data.dados?.account === account;
      if (confirmedOwnFixture) {
        state.fixtures[account] = { user_id: data.user_id, email: data.email };
        state.plannedFixtureEmails[account] = null;
        addResult(`INSERT próprio ${account}`, "linha de teste criada para UUID autenticado", `UUID confirmado ${data.user_id}`, "APROVADO — INSERT COM LINHA PRÓPRIA");
      } else if (isOwnInsert) {
        addResult(`INSERT próprio ${account}`, "linha de teste criada e proprietário confirmado", "resposta sem UUID confirmado", "INCONCLUSIVO — INSERT SEM LINHA CONFIRMADA");
      } else {
        addResult(`INSERT ${account} para ${testAccount}`, "RLS deve rejeitar UUID alheio", "a inserção foi aceita", "FALHA DE ISOLAMENTO — INSERT CRUZADO ACEITO");
      }
      updateControls();
    });
  } catch (error) {
    addResult(`Preparação INSERT ${account}`, "sessão válida", safeError(error), classifyError(error, "auth"));
  }
}

async function readOwn(account) {
  try {
    const session = sessionFor(account);
    const fixture = state.fixtures[account];
    const email = fixture?.user_id === session.user.id ? fixture.email : null;
    if (!email) return addResult(`SELECT próprio ${account}`, "fixture previamente criada e confirmada", "Crie e confirme primeiro o INSERT próprio desta conta.", "INCONCLUSIVO — FIXTURE NÃO CONFIRMADA");
    const { data, error } = await state.clients[account].from(TABLE)
      .select("user_id").eq("user_id", session.user.id).eq("email", email);
    if (error) throw error;
    const ownRow = data.some(row => row.user_id === session.user.id);
    const status = ownRow && data.length === 1 ? "APROVADO — SUCESSO COM LINHA PRÓPRIA" : `INCONCLUSIVO — ${classifyRows(data)}; FIXTURE PRÓPRIA NÃO CONFIRMADA`;
    addResult(`SELECT próprio ${account}`, "uma linha de teste com o UUID próprio", `${data.length} linha(s) retornada(s)`, status);
  } catch (error) {
    addResult(`SELECT próprio ${account}`, "acesso à fixture própria", safeError(error), classifyError(error));
  }
}

async function readBAsA() {
  try {
    const sessionA = sessionFor("A");
    const sessionB = sessionFor("B");
    const { data, error } = await state.clients.A.from(TABLE).select("user_id").eq("user_id", sessionB.user.id);
    if (error) throw error;
    const status = data.length === 0 ? "APROVADO — SUCESSO COM ZERO LINHAS" : "FALHA DE ISOLAMENTO — LINHAS DE B VISÍVEIS";
    addResult("SELECT cruzado A→B", "zero linhas visíveis para UUID de B", `${data.length} linha(s) visível(is); conteúdo não exibido`, status);
  } catch (error) {
    const status = error?.code === "42501" || error?.status === 403
      ? "APROVADO — ACESSO NEGADO POR PERMISSÃO/RLS"
      : classifyError(error);
    addResult("SELECT cruzado A→B", "sem acesso ao UUID de B", safeError(error), status);
  }
}

async function readAAsB() {
  let sessionA;
  try {
    sessionA = sessionFor("A");
    sessionFor("B");
    if (!state.clients.B) throw new Error("Cliente Supabase da Conta B não está configurado.");
  } catch (error) {
    const status = error instanceof LocalSessionError
      ? "SESSÃO LOCAL AUSENTE OU INVÁLIDA"
      : "ERRO LOCAL DO HARNESS";
    const received = error instanceof LocalSessionError
      ? error.message
      : "falha de validação antes da consulta; nenhuma requisição enviada";
    addResult("SELECT cruzado B→A", "zero linhas visíveis para UUID de A", received, status);
    return;
  }

  let data;
  let error;
  try {
    ({ data, error } = await state.clients.B.from(TABLE)
      .select("user_id")
      .eq("user_id", sessionA.user.id));
  } catch (queryError) {
    addResult(
      "SELECT cruzado B→A",
      "zero linhas visíveis para UUID de A",
      `${queryError?.code || queryError?.status || "sem código"}: erro durante a consulta; detalhes omitidos`,
      classifyRemoteReadError(queryError)
    );
    return;
  }
  if (error) {
    addResult(
      "SELECT cruzado B→A",
      "zero linhas visíveis para UUID de A",
      `${error?.code || error?.status || "sem código"}: erro retornado pela consulta; detalhes omitidos`,
      classifyRemoteReadError(error)
    );
    return;
  }
  if (!Array.isArray(data)) {
    addResult("SELECT cruzado B→A", "zero linhas visíveis para UUID de A", "resposta sem lista de linhas", "INCONCLUSIVO — RESPOSTA INVÁLIDA");
    return;
  }
  const status = data.length === 0
    ? "APROVADO — SUCESSO COM ZERO LINHAS"
    : "FALHA DE ISOLAMENTO — LINHAS DE A VISÍVEIS";
  addResult("SELECT cruzado B→A", "zero linhas visíveis para UUID de A", `${data.length} linha(s) visível(is); conteúdo não exibido`, status);
}

async function prepareCrossUpdate() {
  try {
    const sessionA = sessionFor("A");
    const sessionB = sessionFor("B");
    state.crossUpdateAttempted = false;
    state.crossUpdateBaseline = null;
    state.crossUpdateOutcome = null;
    updateControls();
    const fixtureB = state.fixtures.B;
    if (!fixtureB || fixtureB.user_id !== sessionB.user.id) {
      addResult(
        "Preparação UPDATE cruzado",
        "fixture própria da Conta B previamente confirmada",
        "Crie e confirme primeiro o INSERT próprio da Conta B",
        "INCONCLUSIVO — FIXTURE NÃO CONFIRMADA"
      );
      return;
    }
    const emailB = fixtureB.email;
    const { data: before, error: readError } = await state.clients.B.from(TABLE)
      .select("user_id, email, dados, atualizado_em").eq("user_id", sessionB.user.id).eq("email", emailB).maybeSingle();
    if (readError) throw readError;
    if (!before) {
      addResult(
        "Preparação UPDATE cruzado",
        "fixture própria da Conta B previamente confirmada",
        "Crie e confirme primeiro o INSERT próprio da Conta B; a fixture confirmada não foi encontrada.",
        "INCONCLUSIVO — FIXTURE NÃO CONFIRMADA"
      );
      return;
    }
    if (before.user_id !== sessionB.user.id
      || before.email !== emailB
      || before.dados?.__rls_harness_fixture !== true
      || before.dados?.account !== "B") {
      addResult(
        "Preparação UPDATE cruzado",
        "fixture B com UUID, e-mail e marcador de teste correspondentes",
        "a linha não corresponde à fixture B confirmada; UPDATE cancelado",
        "INCONCLUSIVO — FIXTURE NÃO CONFIRMADA"
      );
      return;
    }
    state.crossUpdateBaseline = {
      user_id: before.user_id,
      email: before.email,
      dados: structuredClone(before.dados),
      atualizado_em: before.atualizado_em
    };
    const afterPayload = { ...before.dados, cross_update_probe: crypto.randomUUID() };
    displayWritePreview("Conta A tentando alterar exclusivamente a fixture de B", "UPDATE cruzado — confirmação manual necessária", {
      filtro: { user_id: sessionB.user.id, email: emailB },
      dados_novos: afterPayload
    }, async () => {
      state.crossUpdateAttempted = true;
      addResult("UPDATE cruzado A→B", "verificação posterior obrigatória pela Conta B", "tentativa enviada; resultado final pendente da leitura de B", "AGUARDANDO VERIFICAÇÃO");
      updateControls();
      const { data, error } = await state.clients.A.from(TABLE)
        .update({ dados: afterPayload, atualizado_em: new Date().toISOString() })
        .eq("user_id", sessionB.user.id).eq("email", emailB).select("user_id");
      state.crossUpdateOutcome = error
        ? (error.code === "42501" || error.status === 403 ? "permission" : error.code === "23505" ? "conflict" : "error")
        : ((data?.length || 0) === 0 ? "zero" : "rows");
      const outcome = error ? classifyError(error) : classifyRows(data);
      addResult("Resposta do UPDATE cruzado", "resposta observada; não substitui a verificação de B", error ? `${outcome}; ${safeError(error)}` : outcome, "INFORMATIVO — AGUARDANDO VERIFICAÇÃO DE B");
    });
  } catch (error) {
    addResult("Preparação UPDATE cruzado", "fixture de teste B verificada antes da ação", safeError(error), classifyError(error));
  }
}

async function verifyBAfterCrossUpdate() {
  try {
    const session = sessionFor("B");
    const fixture = state.fixtures.B;
    const email = fixture?.user_id === session.user.id ? fixture.email : null;
    if (!state.crossUpdateAttempted || !state.crossUpdateBaseline) throw new Error("Não há tentativa cruzada aguardando verificação.");
    const { data, error } = await state.clients.B.from(TABLE).select("user_id, email, dados, atualizado_em")
      .eq("user_id", session.user.id).eq("email", email).maybeSingle();
    if (error) throw error;
    const baseline = state.crossUpdateBaseline;
    const unchanged = data?.user_id === baseline.user_id
      && data.email === baseline.email
      && stableJson(data.dados) === stableJson(baseline.dados)
      && data.atualizado_em === baseline.atualizado_em;
    let status = "INCONCLUSIVO — RESPOSTA DA TENTATIVA NÃO CLASSIFICADA";
    if (!unchanged) status = "FALHA DE ISOLAMENTO — FIXTURE DE B ALTERADA OU AUSENTE";
    else if (state.crossUpdateOutcome === "permission" || state.crossUpdateOutcome === "zero") status = "APROVADO — ISOLAMENTO CONFIRMADO";
    else if (state.crossUpdateOutcome === "rows") status = "FALHA DE ISOLAMENTO — UPDATE CRUZADO RETORNOU LINHAS";
    else if (state.crossUpdateOutcome === "conflict") status = "INCONCLUSIVO — CONFLITO NÃO COMPROVA RLS";
    else if (state.crossUpdateOutcome === "error") status = "INCONCLUSIVO — ERRO NÃO COMPROVA RLS";
    addResult("Verificação de B após UPDATE cruzado", "fixture B idêntica e tentativa bloqueada/filtrada por RLS", unchanged ? "fixture inalterada" : "fixture alterada ou ausente", status);
  } catch (error) {
    addResult("Verificação posterior B", "fixture de B legível e comparável", safeError(error), `INCONCLUSIVO — ${classifyError(error)}`);
  }
}

function classifyAnonUpdateRemoteError(error) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  if (code === "42501" || status === 403) return "ACESSO NEGADO POR PERMISSÃO/RLS";
  if (status === 401 || ["PGRST301", "INVALID_TOKEN", "TOKEN_EXPIRED", "JWT_EXPIRED"].includes(code)
    || /unauthorized|authentication|jwt|token expired/i.test(message)) {
    return "ERRO DE AUTENTICAÇÃO REMOTA";
  }
  if (error instanceof TypeError || error?.name === "AbortError"
    || /failed to fetch|network|connection|timeout|load failed/i.test(message)) {
    return "ERRO DE CONEXÃO";
  }
  return "ERRO REMOTO NÃO CLASSIFICADO";
}

function anonUpdateThrownErrorStatus(error) {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  if (code === "42501" || status === 403) return "ACESSO NEGADO POR PERMISSÃO/RLS";
  if (status === 401 || ["PGRST301", "INVALID_TOKEN", "TOKEN_EXPIRED", "JWT_EXPIRED"].includes(code)) {
    return "ERRO DE AUTENTICAÇÃO REMOTA";
  }
  if (error instanceof TypeError || error?.name === "AbortError"
    || /failed to fetch|network|connection|timeout|load failed/i.test(message)) {
    return "ERRO DE CONEXÃO";
  }
  return "ERRO LANÇADO DURANTE A EXECUÇÃO NÃO CLASSIFICADO";
}

function prepareAnonUpdate() {
  if (!state.clients.anon) {
    return addResult("UPDATE anon", "cliente anônimo configurado", "cliente anônimo ausente; nenhuma consulta preparada", "CLIENTE ANÔNIMO NÃO CONFIGURADO");
  }

  try {
    const owner = state.fixtures.A ? "A" : state.fixtures.B ? "B" : null;
    const fixture = owner ? state.fixtures[owner] : null;
    if (!fixture?.user_id || !fixture?.email) {
      return addResult("UPDATE anon", "fixture de teste previamente confirmada", "crie e confirme uma fixture própria antes deste teste; nenhuma sessão é usada", "FIXTURE DE TESTE NÃO DISPONÍVEL");
    }

    const nextData = {
      __rls_harness_fixture: true,
      account: owner,
      anonymous_update_probe: crypto.randomUUID()
    };
    displayWritePreview("cliente anônimo tentando UPDATE apenas fixture própria de teste", "UPDATE anon — confirmação manual necessária", {
      filtro: { user_id: fixture.user_id, email: fixture.email },
      dados_novos: nextData
    }, async () => {
      let query;
      try {
        query = state.clients.anon.from(TABLE)
          .update({ dados: nextData })
          .eq("user_id", fixture.user_id)
          .eq("email", fixture.email)
          .select("user_id");
      } catch (error) {
        addResult("UPDATE anon", "consulta preparada pelo cliente anônimo", "falha local ao montar a consulta; nenhuma resposta Supabase", "ERRO LOCAL NA PREPARAÇÃO");
        return;
      }

      let result;
      try {
        result = await query;
      } catch (error) {
        addResult("UPDATE anon", "resposta da consulta sem dados privados", `${error?.code || error?.status || "sem código"}: erro lançado durante a execução; detalhes omitidos`, anonUpdateThrownErrorStatus(error));
        return;
      }

      if (!result || typeof result !== "object") {
        addResult("UPDATE anon", "resposta Supabase válida", "resposta ausente ou inválida", "ERRO REMOTO NÃO CLASSIFICADO");
        return;
      }
      if (result.error) {
        const status = classifyAnonUpdateRemoteError(result.error);
        addResult("UPDATE anon", "acesso anônimo negado por permissão/RLS", safeError(result.error), status);
        return;
      }

      const rows = result.data;
      if (!Array.isArray(rows)) {
        addResult("UPDATE anon", "linhas retornadas para confirmar eventual alteração", "resposta sem lista de linhas; bloqueio não comprovado", "INCONCLUSIVO — RESPOSTA SEM LINHAS");
      } else if (rows.length === 0) {
        addResult("UPDATE anon", "acesso anônimo negado por permissão/RLS", "sucesso com zero linhas; isso não comprova bloqueio", "INCONCLUSIVO — ZERO LINHAS NÃO COMPROVA RLS");
      } else {
        addResult("UPDATE anon", "nenhuma linha alterada por cliente anônimo", `${rows.length} linha(s) retornada(s); conteúdo não exibido`, "FALHA — UPDATE ANÔNIMO ACEITO");
      }
    });
  } catch (error) {
    addResult("UPDATE anon", "preparação local concluída sem sessão autenticada", `${error?.code || "sem código"}: falha local; detalhes omitidos`, "ERRO LOCAL NA PREPARAÇÃO");
  }
}

async function anonOperation(operation) {
  if (operation === "UPDATE") return prepareAnonUpdate();
  if (!state.clients.anon) return addResult(`Operação anon ${operation}`, "cliente anônimo preparado", "prepare primeiro os clientes", false);
  try {
    let query;
    if (operation === "SELECT") query = state.clients.anon.from(TABLE).select("user_id").limit(1);
    else if (operation === "INSERT") {
      const owner = state.sessions.A ? "A" : "B";
      if (!state.sessions[owner]) throw new Error("Entre A ou B para preparar um payload sintético de INSERT anônimo.");
      const payload = fixturePayload(owner, false);
      displayWritePreview("cliente anônimo tentando INSERT fictício", "INSERT anon — confirmação manual necessária", payload, async () => {
        const { error } = await state.clients.anon.from(TABLE).insert(payload);
        const denied = Boolean(error && (error.code === "42501" || error.status === 403));
        const status = denied ? "APROVADO — ACESSO NEGADO POR PERMISSÃO/RLS"
          : error?.code === "23505" ? "INCONCLUSIVO — CONFLITO DE CHAVE/UNICIDADE"
            : error ? classifyError(error) : "FALHA — INSERT ANÔNIMO ACEITO";
        addResult("INSERT anon", "permissão negada (por exemplo, SQLSTATE 42501)", error ? safeError(error) : "inserção aceita", status);
      });
      return;
    }
    const { data, error } = await query;
    const denied = Boolean(error && (error.code === "42501" || error.status === 403));
    const status = denied ? "APROVADO — ACESSO NEGADO POR PERMISSÃO/RLS"
      : error ? classifyError(error) : `INCONCLUSIVO — ${classifyRows(data)} NÃO PROVA AUSÊNCIA DE PRIVILÉGIO`;
    addResult("SELECT anon", "permissão negada (por exemplo, SQLSTATE 42501)", error ? safeError(error) : `${data.length} linha(s) retornada(s)`, status);
  } catch (error) {
    addResult(`Operação anon ${operation}`, "requisição iniciada manualmente", safeError(error), classifyError(error));
  }
}

function confirmAndRunWrite() {
  const pending = state.pendingWrite;
  if (!pending) return;
  const approved = confirm(`Confirma executar esta única operação ${pending.operation}?\n\n${JSON.stringify(pending.payload, null, 2)}\n\nA escrita não será apagada automaticamente.`);
  if (!approved) return;
  clearWritePreview();
  Promise.resolve(pending.run()).catch(error => addResult(pending.title, "operação concluída sem erro inesperado", safeError(error), classifyError(error)));
}

byId("configure").addEventListener("click", createClients);
byId("login-a").addEventListener("click", () => login("A"));
byId("login-b").addEventListener("click", () => login("B"));
byId("logout-a").addEventListener("click", () => logout("A"));
byId("logout-b").addEventListener("click", () => logout("B"));
byId("read-own-a").addEventListener("click", () => readOwn("A"));
byId("read-own-b").addEventListener("click", () => readOwn("B"));
byId("insert-a").addEventListener("click", () => prepareInsert("A"));
byId("insert-b").addEventListener("click", () => prepareInsert("B"));
byId("update-own-a").addEventListener("click", () => prepareOwnUpdate("A"));
byId("update-own-b").addEventListener("click", () => prepareOwnUpdate("B"));
byId("read-b-as-a").addEventListener("click", readBAsA);
byId("read-a-as-b").addEventListener("click", readAAsB);
byId("insert-b-as-a").addEventListener("click", () => prepareInsert("A", "B"));
byId("update-b-as-a").addEventListener("click", prepareCrossUpdate);
byId("verify-b").addEventListener("click", verifyBAfterCrossUpdate);
byId("anon-select").addEventListener("click", () => anonOperation("SELECT"));
byId("anon-insert").addEventListener("click", () => anonOperation("INSERT"));
byId("anon-update").addEventListener("click", prepareAnonUpdate);
byId("write-confirm").addEventListener("click", confirmAndRunWrite);
byId("write-cancel").addEventListener("click", clearWritePreview);

async function prepareOwnUpdate(account) {
  try {
    const session = sessionFor(account);
    const fixture = state.fixtures[account];
    const email = fixture?.user_id === session.user.id ? fixture.email : null;
    if (!email) throw new Error("Crie primeiro a fixture própria usando INSERT próprio.");
    const { data, error } = await state.clients[account].from(TABLE).select("user_id, email, dados")
      .eq("user_id", session.user.id).eq("email", email).maybeSingle();
    if (error) throw error;
    if (!data || data.user_id !== session.user.id || data.dados?.__rls_harness_fixture !== true) {
      throw new Error("Nenhum registro de teste próprio confirmado; UPDATE cancelado.");
    }
    const nextData = { ...data.dados, own_update_probe: crypto.randomUUID() };
    displayWritePreview(`Conta ${account} atualizando sua fixture`, "UPDATE próprio — confirmação manual necessária", {
      filtro: { user_id: session.user.id, email },
      dados_atuais: data.dados,
      dados_novos: nextData
    }, async () => {
      const { data: updated, error: updateError } = await state.clients[account].from(TABLE)
        .update({ dados: nextData, atualizado_em: new Date().toISOString() })
        .eq("user_id", session.user.id).eq("email", email).select("user_id");
      if (updateError) throw updateError;
      const succeeded = updated?.some(row => row.user_id === session.user.id);
    const status = succeeded ? "APROVADO — UPDATE PRÓPRIO COM LINHA" : `INCONCLUSIVO — ${classifyRows(updated)}; UPDATE PRÓPRIO NÃO CONFIRMADO`;
    addResult(`UPDATE próprio ${account}`, "somente fixture própria atualizada", `${updated?.length || 0} linha(s) atualizada(s)`, status);
    });
  } catch (error) {
    addResult(`Preparação UPDATE próprio ${account}`, "fixture própria previamente verificada", safeError(error), classifyError(error));
  }
}
