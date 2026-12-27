# Trabalhar no Doca

O produto é um plugin do Orca. Preserve os IDs `runtime`, o autor e a licença. Edite o TypeScript em `native/` e o painel em `src/`. Os arquivos em `worker/` e `panel/` são resultados reproduzíveis de `npm run build`.

## Rotina

1. Confirme o checkout, a branch e o estado de trabalho. Preserve mudanças alheias. Use Node 24 e instale pelo lockfile com `npm ci`.
2. Execute `npm run typecheck`, `npm run check:sdk`, `npm test` e `npm run build`. O segundo comando usa os tipos gerados pela CLI do Orca. Separe testes com adaptador, integração real do sistema e validação no painel.
3. Use checkouts, portas e serviços descartáveis. Registre e encerre somente recursos criados pelo próprio teste. Não altere serviços encontrados na máquina, o engine ou volumes preexistentes.
4. Inspecione uma cópia limpa do commit com `orca plugin validate .`, `orca plugin inspect .` e `orca plugin check .`. Teste o painel HTML no Orca. A aprovação do worker é uma decisão do usuário.
5. Reveja o diff e os arquivos compilados. Não inclua dados de projetos, perfis, logs, chaves, caminhos pessoais ou capturas do ambiente. Confira a reprodução do pacote no commit da tag.

## Integração

O painel aceita somente operações semânticas validadas por `orca.panels.handle`. O coletor pertence ao host. A janela mantém sua seleção. A falta de permissão ou de uma fonte deve ser explícita. Nunca use uma sessão histórica, um título ou uma porta isolada como prova de propriedade.
