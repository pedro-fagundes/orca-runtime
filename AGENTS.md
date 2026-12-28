# Trabalhar no Doca

O produto é um plugin do Orca. Preserve os IDs `runtime`, o autor e a licença. Edite o TypeScript em `native/` e o painel em `src/`. Os arquivos em `worker/` e `panel/` são resultados reproduzíveis de `npm run build`.

## Rotina

1. Confirme o checkout, a branch e o estado de trabalho. Preserve mudanças alheias. Use Node 24 e instale pelo lockfile com `npm ci`.
2. Execute `npm run typecheck`, `npm run check:sdk`, `npm test` e `npm run build`. O segundo comando usa os tipos gerados pela CLI do Orca. Separe testes com adaptador, integração real do sistema e validação no painel.
3. Use checkouts, portas e serviços descartáveis. Registre e encerre somente recursos criados pelo próprio teste. Não altere serviços encontrados na máquina, o engine ou volumes preexistentes.
4. Inspecione uma cópia limpa do commit com `orca plugin validate .`, `orca plugin inspect .` e `orca plugin check .`. Teste o painel HTML no Orca. A aprovação do worker é uma decisão do usuário.
5. Reveja o diff e os arquivos compilados. Não inclua dados de projetos, perfis, logs, chaves, caminhos pessoais ou capturas do ambiente. Confira a reprodução do pacote no commit da tag.

## Versões e publicação

- Cada distribuição recebe um número novo. Para uma correção, incremente o último componente. Nunca substitua uma tag ou uma release publicada. Use apenas uma instalação ativa em cada host.
- Antes de distribuir um build de desenvolvimento, use `npm run version:set -- X.Y.Z-dev.N`. Escolha a próxima versão e um contador crescente a partir de 1. O painel mostra o sufixo e a indicação Dev. Para a versão estável use `npm run version:set -- X.Y.Z`. Ambos os comandos sincronizam manifesto, pacote, lockfile e modelo. Depois gere os artefatos com `npm run build` e valide o resultado.
- Execute `npm run release:check` antes da integração. A verificação exige uma versão estável superior às tags locais e às de origin. Confira também as releases existentes no GitHub. Após testar e integrar o commit, use `npm run release:tag` no checkout limpo. O comando repete as verificações, compara HEAD com a main remota e cria somente a tag anotada local. Envie apenas essa tag, sem forçar, e confirme o commit remoto antes de publicar a release. Em caso de conflito interrompa a publicação e preserve o histórico.

## Integração

O painel aceita somente operações semânticas validadas por `orca.panels.handle`. O coletor pertence ao host. A janela mantém sua seleção. A falta de permissão ou de uma fonte deve ser explícita. Nunca use uma sessão histórica, um título ou uma porta isolada como prova de propriedade.

## Contrato de operação local v1

Use a CLI do Doca a partir da raiz física do checkout. Ela é distribuída como `worker/cli.js` e não é um subcomando nativo do Orca. Cada sucesso inclui `contract`, `version`, `host`, `root`, `worktree`, `op` e `result`. Um erro retorna código de saída diferente de zero e `error.code`, `error.message` e `error.action`. O comando de ajuda lista as opções aceitas.

- Leia `doca detect`, `doca config` e `doca list`. Confira host, diretório e revisão. Não use a pasta pessoal como projeto.
- `doca register` cadastra sugestões sem habilitar execução. `doca register --preview` só detecta. `doca validate --stdin` verifica o JSON v1. Compare usando `doca diff --stdin`. Use o mesmo JSON em `doca apply --stdin --expected REVISAO --confirm CONFIRMACAO`. Sem entrada padrão, `diff` e `apply` usam a proposta detectada. Não autorize um script ou destino sem uma decisão explícita de quem responde por esse checkout.
- Confira `doca import --preview` antes de `doca import --expected REVISAO --confirm CONFIRMACAO`. Ambos leem apenas o arquivo de configuração do Doca no checkout. O segundo grava a configuração local privada.
- O padrão é manter a configuração fora do Git. Somente com autorização explícita, use `doca export` para ver a diferença e `doca export --project-file --expected REVISAO --confirm CONFIRMACAO` para escrever `.orca/runtime.json`. Nunca altere AGENTS.md de um projeto a partir deste fluxo. Para reverter uma revisão gravada, use `doca rollback --previous ANTERIOR --expected ATUAL --confirm ATUAL`. Acrescente `--project-file` apenas para reverter o arquivo do checkout. A revisão `absent` representa um arquivo inexistente. Preserve conflitos e refaça a comparação.
- `doca branches` lista branches locais. `doca worktree --source ORIGEM --branch NOVA` calcula o destino. Repita com `--confirm CONFIRMACAO` para criar um checkout separado. O Doca nunca alterna a branch do checkout em uso.
- `doca plan --recipe ID --owner AGENTE` devolve `result.plan` com etapas, portas, dependências, validade, `request` e `confirm`. Se a receita aceitar, informe `--port NUMERO` na prévia. Execute com `doca start --recipe ID --owner AGENTE --request OPERACAO --confirm CONFIRMACAO`. Sem confirmação, `start` é somente uma prévia. Em caso de timeout use o mesmo identificador. Não repita com outro ID antes de conferir `list`.
- Consulte `doca get --run RUN_ID` e `doca logs --run RUN_ID`. Pare somente execuções próprias com `doca stop --run RUN_ID --owner AGENTE`. Para reiniciar, use `doca restart --recipe ID --run RUN_ID --owner AGENTE` e repita com o par `--request` e `--confirm` da nova prévia. A propriedade usa identidade da execução, checkout, origem e rótulo do agente no limite de confiança do mesmo usuário local. O rótulo não autentica usuários diferentes.
- O painel usa o mesmo serviço. A vinculação visual de um processo externo não o torna gerenciado. Não leia ou transcreva dados privados de terminais. Nunca passe credenciais em argumentos, arquivos de configuração ou mensagens.

## Acessos e recuperação

- Uma receita referencia perfis. Somente o usuário fornece valores no cofre protegido do painel. Um agente nunca deve pedir, armazenar ou transmitir blocos de acesso. Em caso de falta de acesso, validade desconhecida, revogação ou vencimento, informe o perfil e o motivo. Não tente outro ambiente ou perfil.
- Para um recurso pendente de uma execução própria, confira `doca recover --run RUN_ID --owner AGENTE`. Revise o ID do container, o contexto e a rede antes de repetir com `--confirm CONFIRMACAO`. Se a autoria ou o início do recurso divergir, preserve o recurso. Este comando libera um recurso por confirmação. Não retoma a aplicação.
- `doca supervisor status` informa o estado do serviço de login e do processo ativo. A instalação e a remoção são decisões pessoais do usuário. Não habilite persistência como parte da configuração de receitas. Veja [ACESSOS.md](ACESSOS.md).
- Quando a versão do processo ativo divergir, conserve a CLI correspondente até encerrar os recursos próprios. Não encerre por PID. Não aplique uma atualização sobre execuções em andamento.

Consulte [o contrato de configuração](CONFIG.md) antes de criar uma receita. Execute `DOCA_TEST_DOCKER=1 npm test` somente com um contexto local, a imagem de teste já disponível e autorização para criar recursos efêmeros.
