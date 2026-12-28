import { interactive, panelOperation } from "./panel.js";
import { Inventory } from "./inventory.js";
import { wire } from "./wire.js";
import { validRequest } from "./model.js";
import { Vault } from "./vault.js";
let shutdown;
function refusal(code, reason) {
    throw Object.assign(new Error(reason), { code });
}
export default function activate(orca) {
    deactivate();
    const source = {
        workspaces: () => orca.host.call('workspace.list', { includeStatus: true }),
        projects: () => orca.host.call('project.list'),
        terminals: (workspaceId) => orca.host.call('terminal.list', { workspaceId }),
        agents: orca.api.major === 1 && orca.api.minor >= 10
            ? (workspaceId) => orca.host.call('agents.list', { workspaceId })
            : undefined,
    };
    const inventory = new Inventory((signal) => interactive(source, signal), (revision) => {
        orca.panels.post('inventory.changed', { epoch: inventory.epoch, revision });
    });
    const request = orca.panels.handle('inventory.read', async (input, ctx) => {
        if (!validRequest(input))
            refusal('invalid_params', 'Revise a operação.');
        if (!['workspace:read', 'agent:read'].every((c) => orca.grantedCapabilities.includes(c)))
            refusal('capability_denied', 'Revise o acesso do Doca.');
        if (orca.api.major !== 1 || orca.api.minor < 7)
            refusal('unavailable', 'Atualize o Orca.');
        try {
            const result = await inventory.get(input.refresh, ctx.signal);
            return {
                op: input.op,
                data: input.epoch === result.epoch && input.revision === result.revision ? null : wire(result),
            };
        }
        catch (e) {
            if (ctx.signal.aborted)
                refusal('cancelled', 'Leitura cancelada.');
            if (['not_permitted', 'capability_denied', 'consent_required'].includes(e?.code ?? ''))
                refusal('capability_denied', 'Revise o acesso.');
            refusal('action_failed', 'Coleta local interrompida. Atualize para tentar novamente.');
        }
    });
    const manage = orca.panels.handle('doca.operation', async (input, ctx) => {
        if (!['workspace:read', 'agent:read'].every((c) => orca.grantedCapabilities.includes(c)))
            refusal('capability_denied', 'Revise o acesso do Doca.');
        return wire(await panelOperation(inventory, input, ctx.signal));
    });
    const vault = new Vault({ secrets: orca.secrets, protection: () => orca.host.call('secrets.protection') });
    const access = orca.panels.handle('doca.access', async (input, ctx) => {
        if (!['workspace:read', 'secrets:own'].every((c) => orca.grantedCapabilities.includes(c)) ||
            !orca.secrets)
            refusal('capability_denied', 'Revise a permissão do cofre.');
        return wire(await vault.dispatch(input, ctx.signal));
    });
    shutdown = () => {
        access.dispose();
        manage.dispose();
        request.dispose();
        inventory.stop();
    };
}
export function deactivate() {
    shutdown?.();
    shutdown = undefined;
}
