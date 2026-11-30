# Souz Content Hub · Entrega 03 (v0.3.0)

Fundação do launcher desktop da Souz Content, com biblioteca para **BG Studio, Screen Capture, Grid Roll, Hunter, Lyra e LyricX**.

## O que funciona agora

- Interface desktop Electron + React + TypeScript: Início, Biblioteca, Loja, Licenças, Atualizações, Configurações e Souz ID.
- Catálogo inicial de 6 produtos, com filtro e pesquisa.
- Escolha e persistência de pasta **Effects Souz Content**.
- Instalação assistida de DLL local por produto FFGL, com verificação básica de cabeçalho PE, hash SHA-256 de cópia e backup da versão anterior.
- Exibição de quais plugins estão instalados (por presença de arquivo).
- Atualizações do Hub via GitHub Releases.
- Souz ID com e-mail confirmado, login, recuperação de senha e dois computadores vinculados por conta quando o serviço de contas estiver configurado.

## O que ainda NÃO funciona

**Ainda faltam validação de licenças dentro dos produtos, pagamentos, download de DLL de servidor, instalação de Lyra/LyricX ou integração automática com preferências do Resolume.** As telas desses recursos estão claramente identificadas como futuras entregas. A validação do PE não garante autenticidade nem segurança; apenas DLLs compiladas por fonte confiável devem ser instaladas. O app não verifica se as DLLs são FFGL válidas nem se o Resolume está aberto.

## Rodando no Windows

Pré-requisitos: Node.js LTS, npm, Windows 10/11.

```bash
npm ci
npm run dev
```

Para compilar o frontend e testar o aplicativo empacotado em modo local:

```bash
npm run build
npm start
```

Para criar um instalador NSIS Windows (execute **em Windows**):

```bash
npm run dist:win
```

Testes:

```bash
npm test
```

## Como usar a instalação local

1. Execute o Hub, abra **Configurações** e escolha a pasta `Effects Souz Content` (ou mantenha a sugerida em Documentos).
2. No Resolume Arena, abra **Preferences → Video → FFGL Plugin Directories** e adicione a pasta configurada no Hub.
3. No Hub, abra **Biblioteca**, encontre um plugin e clique em **Instalar DLL**; selecione o DLL do build oficial do plugin correspondente.
4. Feche e reabra o Resolume para carregá-lo.

O Hub mantém as DLLs diretamente na pasta selecionada, e backups com extensão `.backup`. A pasta `Extra Effects` padrão continua sendo uma alternativa, mas o uso de pasta customizada é oficialmente suportado pelo Resolume.

## Arquitetura

```
src/                     # interface React e catálogo
 electron/main.cjs       # processo principal e operações locais
 electron/preload.cjs    # API IPC isolada (sem nodeIntegration)
 electron/install-core.cjs # rotina de instalação FFGL
 docs/                   # contrato futuro de licenciamento e roadmap
 tests/                  # testes Node
```

O frontend é isolado do Node, e operações de arquivos ficam em canais IPC explicitamente permitidos. O atualizador baixa em segundo plano e aplica a atualização do Hub ao fechar o aplicativo.

## Fonte oficial sobre diretórios FFGL
https://resolume.com/support/en/preferences

## Atualizações automáticas do Hub

Instale a versão 0.1.1 ou superior uma vez. O Hub para Windows consulta o canal estável ao iniciar e a cada quatro horas enquanto estiver aberto. A tela Atualizações acompanha a consulta, o download e a versão pronta para instalar. A atualização preserva a pasta de dados do Hub e as DLLs gerenciadas.

Para distribuir uma alteração, incremente a versão com `npm version patch --no-git-tag-version`, rode `npm ci`, `npm test` e `npm run dist:win`. Na release do GitHub com a tag correspondente (por exemplo, `v0.1.2`), publique juntos o instalador NSIS, o arquivo `latest.yml` e o `.exe.blockmap` gerados em `release/`. Use o nome do instalador indicado em `latest.yml` e o mesmo nome com sufixo `.blockmap` para o mapa de blocos. Preserve o conteúdo dos três arquivos. A release estável e seus arquivos precisam estar acessíveis sem login. Se o código ficar privado, configure um canal de distribuição público separado antes de distribuir o instalador. Credenciais de publicação ficam no ambiente de publicação.

Use assinatura Authenticode com o mesmo publicador nas versões de distribuição. O arquivo `latest.yml` inclui o SHA-512 do instalador associado. O fluxo atualiza o Hub e seu código empacotado. DLLs de produtos, Lyra e LyricX seguem seus próprios fluxos de instalação.

## Configurar o Souz ID

1. Em um projeto Supabase, aplique a migração em `supabase/migrations/`. Ela isola os dispositivos por conta e aplica o limite de dois vínculos no banco de dados.
2. Em Authentication, habilite o provedor Email e a confirmação de e-mail. Configure o SMTP de envio e use os modelos de `supabase/templates/` para confirmação de cadastro e recuperação. Ambos exibem o código numérico configurado no provedor (de seis a dez dígitos). Configure o mínimo de oito caracteres para senhas.
3. Para desenvolvimento, configure `SOUZ_ID_URL` e `SOUZ_ID_PUBLISHABLE_KEY` no terminal que executa `npm run dev`. Para empacotar a versão desktop, crie `electron/souz-id-config.json` com este formato:

   ```json
   {
     "url": "https://<projeto>.supabase.co",
     "key": "<chave publicável do projeto>"
   }
   ```

   A versão desktop só usa esse arquivo embutido. A chave publicável pode estar no aplicativo. Mantenha as chaves de administração e as credenciais do SMTP no servidor.
4. Teste cadastro e recuperação com uma caixa de e-mail real e verifique a troca de computadores antes de publicar a release.

O Hub grava o identificador aleatório da instalação e guarda os tokens no armazenamento criptografado do sistema. A conta recebe o nome do computador e a data do vínculo. Sair encerra a sessão local e preserva o vínculo. Remover um computador libera a vaga. Se os dois computadores estiverem indisponíveis, entre na conta por outro computador para gerenciar a lista e vincular o novo.

## Licenças por produto

Aplique as migrações em ordem no Supabase do ambiente de teste. A Entrega 03 permite que uma conta autenticada consulte suas licenças e ative cada produto em um computador vinculado. A desativação libera a vaga do produto. A remoção de um computador no Souz ID libera todas as ativações daquele computador. O servidor controla validade, revogação, limite por licença e permissões por conta.

Para conceder uma licença no piloto, localize o UUID da conta em Authentication → Users. Uma pessoa com acesso administrativo ao banco pode executar a instrução abaixo no SQL Editor, substituindo o UUID e escolhendo o produto e o número de vagas. A instrução retorna erro se a licença já existir, preservando a concessão anterior.

```sql
insert into public.souz_licenses (user_id, product_id, max_devices)
values ('UUID_DA_CONTA', 'lyra', 1);
```

Produtos disponíveis: `bg-studio`, `screen-capture`, `grid-roll`, `hunter`, `lyra` e `lyricx`. Defina `expires_at` para licenças com prazo e `revoked_at` para revogá-las. O Hub usa a função `souz_list_licenses` para consultar a licença e as instalações ativadas. A integração com os executáveis e DLLs usará os próprios mecanismos de autenticação dos produtos. A autorização para o executável do Lyra está disponível no piloto descrito abaixo.

## Licença usada pelos executáveis (piloto Windows)

O Hub pede ao Supabase uma autorização assinada para um produto já ativado. A autorização é específica para o produto e a instalação do Windows, com validade máxima de 24 horas e limitada pela data de expiração da licença. O servidor recusa nova emissão após revogação ou desativação. Uma autorização offline emitida antes de uma revogação remota pode ser usada até expirar. O Lyra verifica o arquivo ao iniciar e preserva apresentações em andamento.

- Aplique a migração `20261121000001_souz_license_receipts.sql` no ambiente do piloto.
- Configure no serviço `SOUZ_LICENSE_PRIVATE_KEY_B64` com a chave RSA privada PKCS#8 de pelo menos 2048 bits, em Base64. Publique a função Supabase `souz-license-receipt` com a verificação de JWT ativa. A chave privada fica no ambiente do serviço.
- Inclua a chave pública SPKI em PEM no campo `licensePublicKey` de `electron/souz-id-config.json` do Hub e no arquivo `license-public.pem` do Lyra. As duas cópias devem corresponder à chave privada do serviço.
- No Hub, ative a licença do Lyra em **Licenças**, clique em **Preparar acesso offline** e abra o pacote de teste do Lyra. A autorização fica em `%LOCALAPPDATA%\Souz Content\Licenses\lyra.souz-license`.

### Contrato do arquivo SOUZ1

O arquivo contém `SOUZ1.<JSON codificado em base64url>.<assinatura codificada em base64url>`. A assinatura é RSA-SHA256 PKCS#1 v1.5 sobre o texto ASCII anterior ao segundo ponto. O JSON contém `account`, `product`, `device`, `machine`, `iat` e `exp`. Os horários são segundos Unix. O campo `machine` é SHA-256 em hexadecimal de `souz-machine-v1:` seguido do `MachineGuid` do Windows em minúsculas. O verificador fixa o identificador do produto e carrega a chave pública do pacote. O identificador bruto do Windows fica no computador.

O LyricX pode usar o mesmo verificador no processo principal. Plugins FFGL precisam de um verificador nativo e devem conferir o arquivo fora da rotina de renderização. A assinatura da autorização é independente da assinatura Authenticode do instalador.

## Distribuição local de aplicativos

Para preparar um pacote local, rode o comando com o ID do produto, a versão e o caminho do instalador:

```powershell
npm run release:prepare -- lyra 0.6.7 "C:/pacotes/Lyra-Setup-0.6.7-x64.exe"
```

O comando grava o manifesto `lyra-0.6.7.souz-release.json` ao lado do instalador. Distribua os dois arquivos juntos. No Hub para Windows x64, abra o produto e escolha **Instalar aplicativo**. Selecione o manifesto. O Hub verifica a assinatura do manifesto, o tamanho e o SHA-256 e pede confirmação antes de iniciar o instalador oficial.

O publicador usa PowerShell 7 e a chave de distribuição não exportável do usuário Windows que a provisionou. Os demais computadores precisam apenas da chave pública embutida no Hub. Manifestos da versão 0.4.0 devem ser gerados novamente com assinatura. A assinatura do manifesto é independente da assinatura Authenticode do instalador.
