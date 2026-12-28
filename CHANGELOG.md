# Histórico

## 0.3.0

- Descoberta local, validação e revisão de receitas, criação de worktrees, controle por ID, prévia de portas, logs filtrados e associação visual de processos externos.
- Editor guiado de receitas e dependências. O Doca relê uma importação ao confirmar, verifica pré-condições Python e conserva recibos para revisar a liberação de recursos Compose.
- CLI local e painel usam o mesmo serviço. O supervisor sob demanda abre um socket Unix privado e inicia somente entradas aprovadas. O Doca não instala serviços de login automaticamente.
- Recursos locais Compose, alvos de banco declarados e transporte SSH com verificação de destino. As credenciais remotas permanecem bloqueadas na ausência de um provedor validado.
- As capacidades declaradas no Orca são as mesmas da 0.2. O worker passa a gravar o cadastro privado e pode executar receitas autorizadas e controlar os processos que iniciou. Antes de reverter, pare suas execuções pelo histórico. As configurações locais são independentes do Git.

## 0.2.0

- O painel passa a se chamar Doca. Os identificadores do plugin e do painel permanecem `runtime`.
- Inventário local de processos, listeners TCP, pastas, worktrees e containers. Escopo e filtros por painel, coleta compartilhada, estados parciais e detalhes com evidência.
- Acesso novo por worker Node com os privilégios do usuário, leitura de workspace e metadados de agentes. Revise a mudança no Orca. A versão anterior não tinha worker.
- Removida a geração de cenários do pacote. Somente as preferências legadas conhecidas são migradas quando o armazenamento do painel está disponível. Configurações e execuções fictícias mantidas em memória não são importadas.
- Esta etapa é de observação. Não inicia ou para serviços, não lê a saída de processos externos e não garante a relação de PID com terminal.

Para reverter, desative a cópia atual e instale uma tag anterior verificada pelo Git. A linha 0.1 foi um protótipo e não fornece inventário real. Não a use para identificar ou encerrar processos.
