using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace Fujimi.Danboru
{
    public sealed class HttpResult
    {
        public int Status;
        public string Body;
        public HttpResult(int status, string body) { Status = status; Body = body; }
    }

    /// <summary>
    /// Sends one HTTP request. Non-2xx responses are returned, not thrown; throw only when no
    /// response was received (the SDK maps that to GJException "network_error").
    /// </summary>
    public interface IHttpTransport
    {
        Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body);
    }

    /// <summary>Small string key/value persistence for the session and pending OAuth state.</summary>
    public interface ISessionStore
    {
        string Get(string key);
        void Set(string key, string value);
        void Remove(string key);
    }

    public sealed class MemorySessionStore : ISessionStore
    {
        readonly Dictionary<string, string> data = new Dictionary<string, string>();
        public string Get(string key) { string v; return data.TryGetValue(key, out v) ? v : null; }
        public void Set(string key, string value) { data[key] = value; }
        public void Remove(string key) { data.Remove(key); }
    }

    /// <summary>Server error: Code is the server's error code (GoTrue error_code or PostgREST/Postgres code).</summary>
    public sealed class GJException : Exception
    {
        public string Code { get; private set; }
        public int HttpStatus { get; private set; }
        /// <summary>Set on a failed merge when rolling back to the guest also failed; the guest is restored on a later call.</summary>
        public GJException RollbackError { get; internal set; }
        public GJException(string code, string message, int httpStatus = 0) : base(message)
        {
            Code = code;
            HttpStatus = httpStatus;
        }
        public override string ToString() { return "GJException(" + Code + "): " + Message; }
    }

    public sealed class GJConfig
    {
        public string ApiUrl;
        public string AnonKey;
        public string AppKey;
        /// <summary>OAuth return URL; must be in the project's allowed redirect list.</summary>
        public string RedirectUrl = "gamejarvis://auth";

        // Client details sent with link_game. All optional.
        /// <summary>The engine's own platform name, for example Unity's Application.platform. Set by GJ.Init() in Unity.</summary>
        public string Runtime;
        /// <summary>The game's registered platform key, when the game sets one; the SDK never guesses it.</summary>
        public string PlatformKey;
        /// <summary>The game build's version, for example Unity's Application.version. Set by GJ.Init() in Unity.</summary>
        public string BuildVersion;
        /// <summary>Manifest hash the build was published with (Project Settings > Danboru). Set by GJ.Init() in Unity.</summary>
        public string ManifestHash;
        /// <summary>Receives exceptions thrown by Account.Changed handlers. Unity's GJ.Init() uses Debug.LogException.</summary>
        public Action<Exception> HandlerError;
    }

    public sealed class AccountInfo
    {
        public string AccountId;
        public string Status;                       // guest | active | suspended | deleted (server values)
        public List<string> LinkedProviders = new List<string>();
        public string Country;                      // ISO 3166-1 alpha-2, or null until the player sets it
        public string AgeBand;                      // a band key from the server's age bands, or null
        public string ConsentStatus;                // below | at_or_above | unknown: below = no social, no marketing
    }

    public sealed class MergeApp
    {
        public string AppKey;
        public string DefaultStrategy;              // registered strategy
        public Dictionary<string, object> Existing; // progress on the account being signed in to
        public Dictionary<string, object> Guest;    // progress on the guest account
    }

    public sealed class MergePreview
    {
        public List<MergeApp> Apps = new List<MergeApp>();
    }
}
