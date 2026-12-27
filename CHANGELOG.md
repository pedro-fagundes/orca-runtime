# Histórico

## 0.2.0

- O painel passa a se chamar Doca. Os identificadores do plugin e do painel permanecem `runtime`.
- Inventário local de processos, listeners TCP, pastas, worktrees e containers. Escopo e filtros por painel, coleta compartilhada, estados parciais e detalhes com evidência.
- Acesso novo por worker Node com os privilégios do usuário, leitura de workspace e metadados de agentes. Revise a mudança no Orca. A versão anterior não tinha worker.
- Removida a geração de cenários do pacote. Somente as preferências legadas conhecidas são migradas quando o armazenamento do painel está disponível. Configurações e execuções fictícias mantidas em memória não são importadas.
- Esta etapa é de observação. Não inicia ou para serviços, não lê a saída de processos externos e não garante a relação de PID com terminal.

Para reverter, desative a cópia atual e instale uma tag anterior verificada pelo Git. A linha 0.1 foi um protótipo e não fornece inventário real. Não a use para identificar ou encerrar processos.
