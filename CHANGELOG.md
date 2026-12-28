# Histórico

## 0.4.1

- O número no cabeçalho abre uma comparação entre o painel e o worker. Compilações de desenvolvimento têm sufixo próprio. Divergências de versão descartam informações antigas e interrompem ações no painel até uma coleta compatível.
- O supervisor consulta o grupo da execução nas verificações locais de identidade e de término. O inventário e a atribuição de portas continuam considerando todos os processos visíveis do usuário.
- O processo de publicação verifica versões e impede reutilizar números ou criar uma tag fora do commit integrado. Os testes de integração do npm agora rodam em série para reduzir disputas pelos recursos do Mac.
- Mesmos acessos e formatos de configuração da 0.4.0. Para voltar a ela, confira as execuções e dependências gerenciadas, encerre somente as suas e instale painel e CLI da tag anterior juntos.

## 0.4.0

- Ativação de perfis por checkout e ambiente para as receitas e seus bancos. A revisão das credenciais é separada da autorização dos comandos.
- Novo acesso `secrets:own`. Revise a permissão no Orca antes de usar o cofre. Importação inerte, verificação explícita de identidade AWS, perfis separados por escopo, versão e ambiente, validade estrita e revogação local. Uma identidade válida não comprova o vencimento.
- Prazos por processo e dependência, interrupção seletiva e retomada manual. A renovação invalida prévias antigas. A CLI e o painel compartilham o supervisor por usuário.
- O supervisor de login é opcional e requer confirmação própria. O comportamento durante suspensão do sistema não é garantido. Veja [limites, testes e reversão](ACESSOS.md).
- Antes de voltar à 0.3, encerre as execuções pelo histórico e resolva as pendências de recursos próprios. Revogue os acessos que não pretende manter. Remova o supervisor de login, se o tiver instalado, antes de trocar o código. Mantenha painel e CLI na mesma versão.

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
