# Configuração local v1

O Doca guarda um cadastro privado por caminho físico em `~/Library/Application Support/Doca/projects`. O nome do arquivo é derivado do caminho. A chave do host é derivada do usuário, hostname e pasta pessoal. O cadastro pode precisar ser revisto depois de uma migração ou mudança de nome do Mac.

O painel e a CLI aceitam um objeto JSON fechado com `version` igual a `1`, e três listas obrigatórias, `recipes`, `resources` e `databases`. A forma exata e a validação estão em [native/schema.ts](native/schema.ts). Consulte a proposta real do checkout com `doca detect`. Use `doca validate --stdin` e `doca diff --stdin` antes de aplicar. O arquivo de um projeto nunca autoriza execução automaticamente.

## Receitas

| Campo | Contrato |
| --- | --- |
| `id`, `dir` | ID local em minúsculas e diretório relativo ao checkout, inclusive `.` |
| `runtime`, `version` | `node` ou `python` e faixa de versões compatível com semver quando declarada |
| `entry` | Objeto com `kind` igual a `package`, `file` ou `module`. Para pacote, informe `manager` e o nome publicado do `script`. Para arquivo, informe `path` relativo. Para módulo Python, informe `name`. Uvicorn também aceita `target` |
| `port` | Opcional. Número em `value` de 1024 a 65535. O `mode` pode ser `fixed`, `env` com `key` de porta, ou `arg` com `key` igual a `--port` |
| `health` | Objeto com `type` igual a `process`, `tcp` ou `http`. Para HTTP, `path` local obrigatório. Sem redirecionamentos, sucesso 2xx. Com porta declarada o listener precisa ser da própria execução |
| `needs`, `compose` | Listas de IDs de receitas e de recursos. A ordem é resolvida por dependências, sem ciclos |
| `environment` | `local`, `test`, `develop` ou `homologation`. A aplicação recebe o identificador em `DOCA_ENVIRONMENT` |
| `database`, `aws` | IDs opcionais de banco e perfil. Não inclua segredos. Um perfil não validado bloqueia a partida |

A aprovação local associa a configuração, a branch, o commit e os arquivos de entrada verificados. Em pacotes, o Doca verifica o manifesto, não toda a árvore de código ou de dependências. Revise o código, scripts auxiliares e dependências antes de autorizar um checkout. Scripts aprovados têm o acesso do usuário local. A CLI não instala dependências. O runtime Node do supervisor deve estar em um diretório de binários local reconhecido. Python usa primeiro o executável da pasta `.venv` da receita.

### Prévia em Python

O Doca consulta os caminhos do interpretador em [modo isolado e sem carregar o módulo site](https://docs.python.org/3/using/cmdline.html) antes de iniciar a receita. Verifica a entrada local, inclusive arquivos dos módulos e o alvo ASGI, e os [nomes de distribuições instaladas](https://packaging.python.org/en/latest/specifications/recording-installed-packages/) para dependências diretas simples de `pyproject.toml` e `requirements.txt`. A presença não comprova a versão de cada dependência. Marcadores condicionais, URLs e inclusões ficam para revisão. Um módulo fornecido apenas por um carregador personalizado pode exigir uma entrada de arquivo explícita.

A mudança de uma declaração ou de um arquivo Python de entrada local invalida a revisão. Uma mudança no caminho ou na versão do runtime exige outra prévia. O Doca não executa os módulos do projeto na verificação. A partida usa o ambiente preparado do projeto.

## Compose e bancos

- Um recurso inclui `id`, `file` relativo, `service`, `internal` e `published`. A porta TCP deve coincidir com a do arquivo. A partida usa a imagem local e rede padrão, sem build, download, execução de dependências implícitas ou leitura automática do arquivo de ambiente do projeto. Somente um subconjunto das opções Compose é aceito. Use volumes nomeados. O Doca não apaga volumes.
- Cada banco tem `id`, `environment`, `port` local e `protocol` igual a `postgres`, `redis` ou `tcp`. Pode referenciar um recurso `compose` ou um `tunnel`. As variáveis de destino são `DB_HOST` e `DB_PORT`, além de `PGHOST` e `PGPORT` para PostgreSQL. A aplicação precisa respeitar essas variáveis.
- O túnel SSH exige `host`, `user`, `port`, `target`, `targetPort`, `localPort`, `identity` e `knownHosts`. Os dois últimos são nomes de arquivos sob `~/.ssh`, sem conteúdo privado. A identidade do host é obrigatória. O Doca não grava um host novo nem aceita senhas interativas. A operação abre uma porta de loopback apenas quando a partida é autorizada.
- Develop remoto e homologação requerem túnel e referência `access` do banco. A negociação SSL inicial do protocolo PostgreSQL ou um PING Redis separam o transporte do destino. Isso não valida consultas nem permissões de negócio. Não existe seleção de produção.

## Acessos e recuperação em 0.3

Os campos `aws` e `access` são apenas referências nesta versão. Não há provedor de credenciais. Receitas que exigem uma dessas referências, inclusive bancos de develop remoto e homologação, ficam bloqueadas. Não remova uma proteção para executar contra outro destino.

Após queda do supervisor, verifique os grupos e as portas antes de iniciar serviços. Se existir um recibo Compose, abra **Histórico → Revisar recurso**. Verifique identificação, consumidores, rede e contexto. A liberação é explícita. Se o recurso tiver sido reiniciado fora do Doca ou a propriedade não puder ser confirmada, a ação fica bloqueada. Nenhum volume é removido.

## Ciclo de vida

O supervisor sob demanda comunica-se por socket Unix do usuário em pasta privada. Um processo líder por execução guarda o grupo iniciado pelo Doca. Saída do supervisor fecha o IPC e solicita o encerramento do grupo. Depois de perda de identidade, o Doca sinaliza a interrupção em vez de assumir um PID antigo. Containers de outra origem são observados, consumidores compartilham recursos ativos e o último consumidor libera os recursos exclusivos. A janela pode fechar sem interromper o supervisor.

A prévia é válida por dois minutos e o bind é revalidado na partida. A entrega da porta ao programa não é atômica. Se outro processo vencer a corrida, o Doca verifica a propriedade final e informa a falha. Os logs filtrados ficam em memória, com até 160 linhas por execução. O filtro é uma redução de risco. Evite emitir dados privados até nos logs locais.

A descoberta percorre apenas projetos selecionados, com limite de profundidade, quantidade de pastas e tamanho de arquivos. Exclui dependências, caches, artefatos e diretórios sensíveis. Sugestões ambíguas aguardam revisão. A aplicação de configurações usa revisão esperada, gravação por arquivo temporário e cópia privada para reversão. Essa proteção detecta alterações entre prévia e confirmação. Não substitui a coordenação com editores externos simultâneos.
