# Doca para Orca

Painel de runtimes para macOS. Descubra quem está usando uma porta, compare checkouts e inicie serviços com as dependências e os acessos revisados. Projeto comunitário gratuito, independente do Orca. Licença MIT.

## Instalação

Use Orca 1.4.315 ou posterior. Em **Settings → Plugins**, escolha **Add plugin → From a Git URL…** e informe a referência de uma [versão publicada](https://github.com/pedro-fagundes/orca-runtime/releases). Confira o autor `pedro-fagundes`, o commit e os acessos antes de instalar. A identidade Git é `pedro-fagundes.runtime`. Uma pasta de desenvolvimento recebe a identidade `local.runtime`. Use uma única cópia ativa.

Para atualizar uma instalação anterior, use **Review update** quando o Orca solicitar outra revisão de acesso. Confira a versão do cabeçalho e desative uma eventual pasta de desenvolvimento que esteja exibindo o painel antigo. Abra **Doca** na barra lateral direita. O HTML e os módulos ESM estão incluídos. Não é necessário iniciar o Vite nem instalar dependências para usar o painel. Cada Mac lê seus próprios recursos.

Clique no número ao lado de **Doca** para comparar as versões do painel e do worker. A indicação **Dev** identifica uma compilação de desenvolvimento. Se aparecer **Versões diferentes**, confira a instalação ativa em Plugins, reabra o painel e atualize a coleta. O painel descarta os dados incompatíveis e só volta a oferecer ações após receber uma resposta compatível.

## O que é medido

- **Aplicações** reúne Node e Python pelo parentesco e grupo dos processos. Mostra também tarefas sem porta e transportes SSH ou SSM identificáveis. Uma sessão de terminal ou agente não cria uma aplicação.
- **Portas** lista listeners TCP do usuário e publicações Docker. O encaminhador do engine pode aparecer como dono local da mesma porta. Saúde e escuta são informações independentes.
- **Containers** distingue contexto Unix local, projeto Compose, saúde declarada, portas internas, publicações, volumes nomeados em uso e dependências declaradas. O Docker é opcional.
- **Ferramentas** separa auxiliares conhecidos do IDE e dos agentes. Não há inferência de autoria por nome do processo.
- **Workspaces** exibe pastas, checkouts, revisões e metadados de terminais e agentes que o SDK disponibiliza. Um título de conversa ou aba não identifica um processo.

O seletor distingue workspace, projeto, host inteiro e itens sem vínculo. A raiz pessoal não engloba todos os diretórios. Um mesmo inventário atende as janelas no host. Cada painel mantém sua seleção e sua busca. O caminho físico e a revisão Git qualificam o vínculo. Diretórios aninhados podem indicar uma associação provável. Itens observados são somente leitura.

Use **/** para buscar, as setas nos seletores de recursos, **Enter** para abrir detalhes e **Esc** para fechar. A coleta automática ocorre a cada dez segundos com o painel visível. Um aviso identifica dados antigos, permissões pendentes e fontes indisponíveis. Sem worker não há inventário.

## Executar e gerenciar

Escolha **Executar** e o checkout. O botão de descoberta atualiza cadastros privados dos projetos locais. **Receitas** compara a proposta e permite autorizar a configuração local ou importar explicitamente um arquivo de projeto. Revise cada script antes da aprovação. **Worktree** oferece prévia de uma branch nova em outro diretório. **Histórico** mostra runId, origem, dependências, saúde, logs, parada e reinício das execuções gerenciadas.

Para a CLI, use Node 24 e execute `node /caminho/do/plugin/worker/cli.js help` na raiz do checkout. É possível criar um link chamado `doca` para esse arquivo no PATH. Veja o [contrato de configuração](CONFIG.md) e os [comandos por agente](AGENTS.md). A CLI do Doca e a CLI do Orca são programas diferentes.

Os controles de ciclo de vida iniciam um supervisor local sob demanda. Ele pode continuar depois de fechar o painel. O supervisor usa Node instalado no Mac. A execução de receitas usa os runtimes e as dependências já preparados pelo usuário. O Docker Compose é opcional e o acesso SSH exige identidade e destino explicitamente configurados.

### Acessos e vencimento

1. Em **Receitas**, escolha a entrada, o ambiente e a verificação de prontidão. Para banco ou AWS, informe apenas referências a perfis. Compare e autorize a configuração local.
2. Em **Acessos**, confira checkout, escopo e ambiente. Importe uma sessão SSO nomeada ou cole um bloco de exportação no campo protegido. Para AWS, confirme a consulta externa e a conta e identidade esperadas. Os valores não são devolvidos à interface.
3. Revise o plano de partida. A prévia distingue processos novos de dependências reutilizadas. Se a porta configurável estiver ocupada, confira a alternativa antes de iniciar.
4. O vencimento ou a revogação invalida a versão e encerra seus dependentes gerenciados. **Renovar** cria outra versão. Reiniciar exige nova confirmação. Consulte o [guia de acessos e recuperação](ACESSOS.md).

O supervisor de login é opcional e separado da instalação do plugin. O encerramento do Orca, o repouso e o retorno do Mac exigem validação no ambiente em uso. Não há garantia de interrupção pontual com o Mac suspenso.

## Acesso e privacidade

A partir de 0.2, a atualização requer revisão de acesso. O perfil `trusted-worker` executa código Node com os privilégios do usuário no host. As capacidades do Orca não são uma sandbox do sistema operacional.

| Acesso | Finalidade |
| --- | --- |
| `workspace:read` | Contexto da janela, projetos, workspaces e identificadores de terminais |
| `agent:read` | Tipo e estado das sessões no workspace |
| `secrets:own` | A partir de 0.4, cofre do próprio plugin com proteção confirmada pelo sistema |

O worker usa ps, lsof, Git e a CLI Docker para metadados locais. Não solicita texto do terminal, histórico de conversas ou ambiente dos processos. Não transmite inventários nem inclui telemetria. A CLI Docker só é usada com um endpoint Unix local. Metadados do painel podem revelar nomes e caminhos privados. Revise capturas antes de compartilhá-las. Verificações AWS autorizadas usam a AWS CLI v2. Túneis SSH e serviços escolhidos podem fazer conexões externas. O cadastro, as associações e o histórico ficam na pasta privada `~/Library/Application Support/Doca`. O cofre tem seu próprio armazenamento. Desinstalar o painel não encerra automaticamente serviços nem remove o cadastro.

## Desenvolvimento

Use Node 24, npm e a CLI do Orca compatível.

```sh
npm ci
npm run typecheck
npm run check:sdk
npm test
npm run build
```

O comando de teste executa um arquivo de cada vez. Os ensaios de processos e portas compartilham recursos do macOS.

O build verifica o HTML autocontido, os módulos do worker, as versões e as capacidades. A inspeção da distribuição deve ocorrer sobre os arquivos rastreados, sem `node_modules`, `dist` ou diretórios de desenvolvimento. Consulte [AGENTS.md](AGENTS.md) para a rotina de teste. Detalhes de atualização e reversão em [CHANGELOG.md](CHANGELOG.md).
