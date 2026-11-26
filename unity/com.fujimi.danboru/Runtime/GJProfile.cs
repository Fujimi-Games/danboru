using System.Collections.Generic;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    /// <summary>Per-app progress, validated server-side against the profile schema the app registered.</summary>
    public sealed class GJProfile
    {
        readonly GJClient c;
        internal GJProfile(GJClient client) { c = client; }

        /// <summary>The signed-in account's progress for this app (empty when none recorded).</summary>
        public async Task<Dictionary<string, object>> Get()
        {
            using var op = c.Op();
            await c.Ready();
            var rows = GJJson.Arr(await c.Rpc("get_my_games", new Dictionary<string, object> { { "p_app_key", c.Config.AppKey } }));
            if (rows != null)
                foreach (object row in rows)
                    if (GJJson.Str(row, "app_key") == c.Config.AppKey)
                        return GJJson.Obj(GJJson.Obj(row)["progress"]) ?? new Dictionary<string, object>();
            return new Dictionary<string, object>();
        }

        /// <summary>Merges patch into the stored progress; returns the stored progress. Invalid fields throw GJException.</summary>
        public async Task<Dictionary<string, object>> Save(IDictionary<string, object> patch)
        {
            using var op = c.Op();
            await c.Ready();
            object r = await c.Rpc("save_progress", new Dictionary<string, object>
            {
                { "p_app_key", c.Config.AppKey }, { "p_patch", patch }
            });
            return GJJson.Obj(r);
        }
    }
}
