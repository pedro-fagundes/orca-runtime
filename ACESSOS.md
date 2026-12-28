# Acessos, prazos e recuperação

## Antes de começar

Use uma instalação de confiança do Orca e do Doca. O worker executa Node com os privilégios do usuário. Um script aprovado pode ler valores entregues à sua aplicação e pode fazer conexões de rede. Revise a entrada, o checkout, os scripts auxiliares, o destino do banco e as permissões do perfil. Trabalhe com contas e ambientes de desenvolvimento e teste. Não compartilhe blocos de exportação por chat, argumentos, repositórios ou histórico de terminal.

O painel identifica cada acesso por checkout físico, escopo, ambiente e perfil. Uma versão também guarda a revisão aprovada da configuração e dos arquivos verificados. Alterar uma dessas entradas exige nova conferência. O nome de uma branch não escolhe conta, banco ou região.

## Configurar sem gravar valores no projeto

1. Em **Executar → Receitas**, selecione a receita e o ambiente. Configure os IDs do perfil AWS e do banco conforme necessário. Para um banco protegido, informe a referência de acesso no próprio banco. Compare e aprove a revisão.
2. Em **Acessos**, localize o perfil e escolha **Importar**. O Doca exige a permissão `secrets:own` e a resposta `os-keyring` da [API do cofre do Orca](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md). Sem essa confirmação, não há gravação alternativa em texto.
3. Para o banco, escolha usuário e senha ou uma identidade AWS restrita. Para AWS, indique conta, nome exato da função assumida ou usuário IAM e região. Confira o destino antes de autorizar a consulta de identidade. Falha de rede, identidade divergente e vencimento são motivos diferentes para recusar o acesso.
4. Escolha a origem e a validade. A versão fica disponível para novas partidas por até 15 minutos e no máximo até o vencimento. Para voltar a usá-la, escolha **Ativar**. A ativação de AWS repete a verificação de identidade. A janela de ativação é uma restrição para novas partidas. Uma execução em andamento obedece ao seu prazo efetivo.

### Origens aceitas

| Origem | Dados de entrada | Regra |
| --- | --- | --- |
| IAM Identity Center | Nome explícito de perfil SSO já autenticado na AWS CLI v2, com `sso_session`, conta e função | O Doca lê o vencimento da credencial exportada. Não escolhe o perfil padrão nem executa um provedor personalizado |
| Exportação AWS | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e, para sessões, `AWS_SESSION_TOKEN` | Uma data `AWS_CREDENTIAL_EXPIRATION` colada limita a escolha do usuário. Ela não tem a autoridade de uma resposta do provedor |
| Banco | `DB_USER` e `DB_PASSWORD` | O usuário declara o limite local ou confirma que o acesso é permanente |

No campo de importação use uma atribuição por linha, com ou sem `export`. A leitura aceita aspas simples ou duplas delimitadoras. O analisador rejeita nomes desconhecidos, atribuições repetidas, comandos, expansões, escapes e vários caracteres de shell, inclusive em valores citados. Não altere a senha para contornar a validação. O campo de entrada é temporário. Colar dados não limpa automaticamente a área de transferência do sistema.

Para sessões use o prazo fornecido pela AWS ou adote expressamente um limite local conservador. O limite local não altera o prazo real e o provedor pode revogar o acesso antes dele. A opção de validade desconhecida bloqueia a partida. Um token de sessão impede marcar a versão como permanente. [GetCallerIdentity](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html) verifica quem chama o serviço. O vencimento vem de [Credentials](https://docs.aws.amazon.com/STS/latest/APIReference/API_Credentials.html) quando a [exportação da AWS CLI](https://docs.aws.amazon.com/cli/latest/reference/configure/export-credentials.html) o fornece. Veja também o [guia de perfis SSO](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html).

### Separação dos acessos

- O perfil geral entrega variáveis `AWS_*` à receita autorizada. O perfil de banco baseado em AWS entrega `DB_AWS_*`. A aplicação precisa usar o prefixo correto.
- Usuário e senha seguem em `DB_USER` e `DB_PASSWORD`. Para PostgreSQL, o Doca também define `PGUSER` e `PGPASSWORD`. O teste de destino não autentica um usuário no banco.
- O valor persistente fica no cofre. Metadados locais incluem conta esperada, função, região, revisão, ID da versão e validade. O supervisor mantém os valores ativados em memória e passa os necessários para o ambiente do processo iniciado. Não há isolamento contra outro código rodando como o mesmo usuário.
- Ao renovar, os processos existentes mantêm suas versões e prazos. As próximas partidas exigem a nova versão e uma nova prévia. O Doca não reutiliza uma dependência ligada a outra versão, inclusive por um serviço intermediário.
- **Revogar** retira uma autorização local do Doca. Isso não revoga uma sessão no provedor. Confira o impacto exibido. Dependentes diretos e transitivos daquela versão devem encerrar. A última saída libera o túnel exclusivo. Para voltar a executar, confirme um novo plano.

## Supervisor no macOS

O modo padrão inicia o supervisor sob demanda. A interface local usa socket Unix privado. O supervisor não depende de uma aba aberta. Enquanto há processos, planos pendentes, acessos ativos ou recursos em uso, ele permanece disponível. Quando ocioso, encerra a sessão. Consulte a situação com `doca supervisor status`. Os campos `installed`, `loaded` e `active.online` indicam, respectivamente, o arquivo de login, o serviço carregado e a resposta do processo.

A opção persistente é um [LaunchAgent de usuário](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) chamado `io.github.pedro-fagundes.doca`. Não é habilitada ao instalar o plugin. Aponte a CLI para uma cópia estável do código. Um caminho temporário ou removido em uma atualização não serve para o login. A decisão de instalar ou remover pertence ao usuário.

| Ação | Prévia sem mudança | Confirmação pessoal |
| --- | --- | --- |
| Instalar | `doca supervisor install` | `doca supervisor install --confirm CONFIRMACAO` |
| Remover | `doca supervisor remove` | `doca supervisor remove --confirm CONFIRMACAO` |

Confira a versão, o executável Node e o caminho do script. Se a prévia estiver bloqueada, consulte o histórico, pare apenas suas execuções e aguarde o fim da instância sob demanda. Confira o estado após a operação. Antes de mover ou atualizar a cópia usada no login, remova o agente pela CLI correspondente. Nenhum valor de perfil faz parte do arquivo de login.

## Depois de falha ou repouso

O macOS mantém os bloqueios de instância e de histórico enquanto os descritores estão abertos. A saída do processo os libera mesmo quando a gravação foi interrompida. Os arquivos vazios em `locks/` podem permanecer. Não os apague para forçar a partida de outra instância. Consulte [open(2) da Apple](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/open.2.html) para o comportamento de `O_EXLOCK`.

O líder de cada grupo gerenciado verifica o prazo efetivo e a conexão com o supervisor. Se a conexão for perdida, solicita o encerramento do próprio grupo. Um processo que se separa deliberadamente do grupo não herda essa garantia. Na recuperação, o supervisor trata execuções anteriores como interrompidas ou vencidas. Um PID salvo não transfere controle. Nenhum servidor reinicia por renovação ou no login.

Confira **Histórico**, a lista de portas e os containers. Se houver um recurso Compose identificado, use **Revisar recurso**. O Doca compara origem, consumidores, grupo, contexto Docker, identificação completa, marca de criação, início e rede. Se o recurso for compartilhado ou tiver sido reiniciado externamente, preserve-o e investigue. Uma falha durante a criação pode preceder o primeiro registro completo. Nesse caso não há remoção automática por nome. Nunca se usa uma limpeza global do engine ou dos volumes.

Os testes com processos locais, transporte de laboratório, prazos curtos e falhas de supervisor não comprovam acesso a um provedor externo. O exercício do cofre com valores sintéticos e o teste do arquivo de login em pasta isolada também não medem o comportamento de uma instalação real após reiniciar o Mac. Durante repouso o processo não executa verificações. Ao voltar, confira a hora, a disponibilidade do supervisor e os recursos antes de retomar. Não use o Doca como único controle de revogação no provedor.
