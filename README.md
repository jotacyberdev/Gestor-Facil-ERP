# Gestor Fácil ERP

Aplicação web de gestão para autônomos, prestadores de serviço e pequenos negócios. O Gestor Fácil reúne informações operacionais em um único espaço no navegador e oferece autenticação de contas pelo Supabase.

> **Estado do projeto:** algumas áreas são locais ou demonstrativas. A sincronização de backups na nuvem está desativada e os documentos fiscais gerados são prévias internas sem validade fiscal.

## Objetivo

Ajudar pequenos empreendedores a organizar clientes, vendas, serviços, estoque, valores a receber, agendamentos e informações financeiras. O projeto usa HTML, CSS e JavaScript, sem framework de interface ou etapa de compilação.

## Funcionalidades disponíveis

- Painel com resumos operacionais e financeiros.
- Cadastro e manutenção local de clientes.
- Controle de produtos, quantidades e movimentações de estoque.
- Registro de vendas e serviços, com integração local ao estoque e ao financeiro.
- Caderneta de valores a receber e registro de pagamentos.
- Organização de agendamentos.
- Relatórios baseados nos dados cadastrados no navegador.
- Perfil com foto e configurações fiscais locais.
- Exportação do espaço da conta para arquivo JSON e restauração manual desse arquivo.
- Abertura de mensagens pré-preenchidas no WhatsApp após ação do usuário.

## Tecnologias

- HTML5, CSS3 e JavaScript puro (ES6+).
- Supabase Auth pelo cliente JavaScript carregado via CDN.
- `localStorage` do navegador para os dados de trabalho.
- Google Fonts para tipografia.
- Links `wa.me` para abrir o WhatsApp com mensagens preparadas pelo aplicativo.

## Requisitos

- Navegador moderno com JavaScript e `localStorage` habilitados.
- Python 3 para o servidor HTTP local indicado abaixo, ou outro servidor estático equivalente.
- Conexão com a internet para carregar o Supabase JS, autenticar e obter as fontes externas.

Não há `package.json`, instalação de dependências por npm ou comando de build neste projeto.

## Clonar e abrir o projeto

Depois que o repositório estiver disponível no GitHub, substitua `URL_DO_REPOSITORIO` pelo endereço fornecido pelo GitHub:

```bash
git clone URL_DO_REPOSITORIO
cd NOME_DA_PASTA_CLONADA
```

Abra a pasta clonada no Visual Studio Code (ou outro editor). Para abrir pelo terminal:

```bash
code .
```

O comando `code` depende da instalação e configuração do Visual Studio Code no `PATH`.

## Executar com servidor HTTP local

Na raiz do projeto, inicie um servidor estático:

**Windows (PowerShell):**

```powershell
py -m http.server 8000
```

**macOS ou Linux:**

```bash
python3 -m http.server 8000
```

Abra `http://localhost:8000` no navegador. Para encerrar o servidor, pressione `Ctrl+C` no terminal.

## Autenticação Supabase

O cadastro e o login usam Supabase Auth com e-mail e senha. O cliente recupera a sessão existente ao carregar a aplicação. A URL do projeto e a chave publicável estão configuradas em `app.js`; a chave publicável é destinada ao uso no navegador e não substitui as políticas de segurança do banco. **Nunca coloque uma chave `service_role` ou outro segredo no frontend.**

Antes de usar ou publicar o aplicativo, confirme que a configuração aponta para o projeto Supabase pretendido e que as URLs do site e de redirecionamento estão autorizadas nas configurações de Auth desse projeto. Este repositório não configura automaticamente projetos Supabase.

O formulário apresenta confirmações independentes dos Termos de Uso e da Política de Privacidade. O registro definitivo dos eventos depende da configuração do banco. A migration de trigger exige metadados de aceite com versões vigentes, mas o cadastro atual envia apenas nome e profissão; portanto, essa integração precisa ser alinhada e validada antes de depender do trigger para aceitar novos cadastros.

## Armazenamento e backups JSON

Os dados de trabalho são armazenados no `localStorage` do navegador, em um espaço associado ao UUID da conta autenticada. Isso não sincroniza dados entre dispositivos e não é um backup remoto. O conteúdo local pode ser perdido se os dados do navegador forem removidos e não é criptografado pelo aplicativo.

Em **Configurações**, a pessoa usuária pode exportar um arquivo JSON e restaurar manualmente um arquivo exportado. O arquivo pode conter informações pessoais, comerciais, financeiras, fiscais e de clientes; mantenha-o em local protegido e revise-o antes de compartilhar. A restauração é feita após confirmação e escreve no espaço local da conta autenticada.

Dados antigos guardados em versões anteriores do navegador podem não ser transferidos automaticamente para o espaço atual da conta. Faça uma exportação e confira os dados antes de limpar o armazenamento do navegador.

## Estado atual e limitações

| Área | Estado nesta versão |
| --- | --- |
| Autenticação | Cadastro, login, sessão e logout via Supabase Auth. |
| Dados de trabalho | Armazenamento local no navegador, por conta e dispositivo. |
| Exportação e restauração | Arquivo JSON manual. Os arquivos exportados ficam sob responsabilidade de quem os baixa. |
| Backup na nuvem | **Desativado**; os controles da interface permanecem indisponíveis. |
| WhatsApp | Abre uma mensagem pré-preenchida após ação do usuário; não envia mensagens automaticamente. |
| Documentos fiscais | Pré-visualizações e simulações internas, sem transmissão à SEFAZ ou Prefeitura e sem validade fiscal. |
| Consulta ViaCEP/BrasilAPI | Não identificada como implementada no código atual. |
| Analytics e publicidade | Não identificados nos arquivos atuais. |

A aplicação não oferece sincronização de dados entre dispositivos, serviço de recuperação de backups ou emissão/transmissão fiscal real. A presença de uma chave publicável no frontend não certifica a segurança do projeto: as permissões e políticas do Supabase precisam ser configuradas e verificadas separadamente. Este README não declara conformidade jurídica nem certificação de segurança.

Há um harness manual em `tests/rls-isolation/` para testar políticas da tabela de backups. Use-o somente no ambiente de teste aprovado: operações de escrita exigem confirmação, podem criar registros persistentes e não são removidas automaticamente.

## Migrations Supabase

Os arquivos em `supabase/migrations/` definem tabelas de versões de documentos legais e eventos de aceite; uma migration adicional cria um trigger para validar metadados no cadastro. As migrations não são executadas pelo servidor estático ou pela Vercel. Revise-as e aplique-as manualmente no ambiente apropriado, depois de preparar versões documentais válidas e alinhar o cadastro aos metadados esperados pelo trigger. Não use este repositório para presumir o estado de um banco remoto.

## Hospedagem na Vercel

O projeto pode ser hospedado como site estático:

1. Envie o repositório ao GitHub somente depois de revisar os arquivos e documentos que serão públicos.
2. Importe o repositório na Vercel.
3. Selecione a pasta raiz como diretório do projeto e mantenha os comandos de build e diretório de saída vazios, pois não há etapa de compilação.
4. Após o deploy, configure e confirme as URLs permitidas no Supabase Auth para o endereço publicado.
5. Verifique cadastro, confirmação de e-mail, login e acesso aos documentos legais no domínio publicado.

Como os valores públicos do cliente Supabase estão atualmente definidos em `app.js`, variáveis de ambiente cadastradas na Vercel não os substituem automaticamente. Confirme o projeto configurado no código antes do deploy e mantenha qualquer chave privada fora do repositório e do navegador.

## Estrutura principal

```text
.
├── app.js
├── index.html
├── style.css
├── logo.jpeg
├── docs/
├── supabase/migrations/
└── tests/rls-isolation/
```

Os documentos legais em `docs/` ainda contêm informações pendentes e estão marcados como rascunhos. Não os trate como documentos aprovados ou vigentes até completar as informações e realizar a revisão necessária.
