# Harness manual de isolamento RLS

## Classificacao de resultados

- SQLSTATE `42501` ou HTTP 403 e classificado como acesso negado por permissao/RLS.
- SQLSTATE `23505` e classificado como conflito de chave primaria/unicidade e fica inconclusivo; nao conta como bloqueio RLS.
- Erros de autenticacao e de conexao recebem categorias separadas.
- Respostas sem erro indicam explicitamente sucesso com zero linhas ou com linhas. Zero linhas, isoladamente, nao comprova falta de privilegios.
- O UPDATE cruzado fica em `AGUARDANDO VERIFICACAO` ate B reler a propria fixture. So a comparacao inalterada pode aprovar o isolamento; alteracao/ausencia marca falha, e conflito ou outro erro permanece inconclusivo.
- Os campos de senha usam `autocomplete="off"`; o codigo limpa os campos apos a tentativa de autenticacao e nao usa armazenamento Web para credenciais.

Este harness é independente do Gestor Fácil ERP. Ele não importa nem altera `app.js`, `index.html` ou configurações Supabase. Usa a biblioteca Supabase JS v2 via CDN e aceita somente uma chave com prefixo `sb_publishable_`; não use nem cole `service_role`.

## Abrir localmente

Na raiz do repositório, inicie um servidor estático local:

```powershell
python -m http.server 8000
```

Abra `http://localhost:8000/tests/rls-isolation/rls-test.html`. A página precisa ser servida por HTTP para que o navegador carregue a biblioteca CDN e faça chamadas ao Supabase. O harness não requer instalação de dependências.

## Preparação

1. Use somente projeto/ambiente aprovado para testes. As operações de escrita criam registros persistentes e este harness não os exclui.
2. Crie ou escolha duas contas de teste independentes no Supabase Auth. Não use contas de clientes nem dados reais.
3. Informe a URL e a chave publicável atuais do projeto no formulário. A chave é mantida somente no campo da página durante a preparação dos clientes e removida do campo logo após a inicialização; não é escrita em arquivo nem em `localStorage` pelo harness.
4. Faça login manualmente em A e B. As senhas são lidas do campo, apagadas imediatamente e não são mostradas nem gravadas. O harness exibe somente os UUIDs das sessões.

## Isolamento das sessões

São criados três clientes independentes: Conta A, Conta B e anon. A e B usam `auth.storageKey` diferentes (`gestor-facil-rls-harness-account-a` e `gestor-facil-rls-harness-account-b`). Cada cliente também usa `persistSession: false`, `autoRefreshToken: false` e `detectSessionInUrl: false`; as sessões permanecem em memória e não são compartilhadas ou retomadas entre carregamentos. Logout chama `signOut()` apenas no cliente selecionado.

Preparar clientes não faz login, consulta nem escrita. Ao carregar o HTML, o JavaScript apenas registra handlers de botões. Não há chamadas automáticas a Auth ou à tabela.

## Roteiro manual recomendado

1. Preparar clientes, autenticar A e B e conferir que os UUIDs são distintos.
2. Preparar e confirmar um `INSERT` próprio para A; repetir para B. Cada payload é fictício, recebe `email` único `rls-test-...@example.invalid`, inclui o UUID Auth próprio e aparece integralmente antes da confirmação.
3. Executar leitura própria A e B. O harness consulta apenas a fixture identificada por `user_id` e email de teste e mostra contagem/UUID, não o conteúdo de backups gerais.
4. Como A, consultar o UUID de B. RLS deve retornar zero linhas; se a operação for negada por permissão, o harness informa o código. Nenhum conteúdo de linha cruzada é exibido.
5. Como A, preparar tentativa de inserção com UUID de B. O payload é exibido e a escrita exige confirmação individual; espera-se rejeição RLS, tipicamente SQLSTATE `42501`.
6. Preparar atualização própria; o harness exige e relê uma fixture marcada como teste e pertencente àquela conta. A atualização só ocorre após revisão e confirmação do payload.
7. Preparar tentativa de atualização cruzada A→B. A preparação verifica a fixture de B usando a própria sessão B, mas a escrita é enviada pelo cliente A e filtrada pelo UUID/email da fixture B. Após a tentativa, executar a verificação explícita como B; a fixture deve permanecer sem o marcador de alteração cruzada.
8. Executar os testes anon manualmente. O SELECT deve resultar em erro de permissão, especialmente `42501`, não apenas array vazio. INSERT e UPDATE exibem payload e pedem confirmação individual. Espera-se erro de permissão.

## Escritas e registros persistentes

Nenhum `INSERT` ou `UPDATE` roda automaticamente. Para cada escrita: acione o botão de preparação, revise o payload completo exibido e confirme a operação individualmente. Fechar ou cancelar a confirmação não executa a escrita. O harness nunca executa `DELETE`, limpeza, SQL, migrations ou operações de manutenção. Fixtures criadas ficam na tabela até remoção manual futura autorizada por você.

Não execute testes em produção sem autorização específica. Se uma tentativa cruzada de UPDATE for aceita, a fixture B de teste pode ter sido alterada; o harness não tenta restaurá-la automaticamente. A verificação posterior de B reportará o resultado.

## Interpretação

- Erro `42501`/HTTP 403 nos testes anon e de escrita cruzada é resultado esperado de bloqueio.
- SELECT cruzado retornando zero linhas é esperado sob RLS. Se retornar qualquer linha, o resultado é marcado para revisão e seu conteúdo não é mostrado.
- Um erro de chave primária, conexão ou autenticação não prova que RLS bloqueou a operação; o código/mensagem é apresentado para diagnóstico.
- A coluna `email` permanece chave primária no esquema conhecido. O harness gera emails fictícios únicos; conflito de chave é distinguido de erro de permissão.
- Um resultado deste harness não substitui revisão das policies e grants no painel Supabase.
