#if UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace Fujimi.Danboru
{
    public sealed class UnityWebRequestTransport : IHttpTransport
    {
        /// <summary>Seconds before a request with no answer fails as a network error (0 = no limit).</summary>
        public int TimeoutSeconds = 30;

        public Task<HttpResult> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            var tcs = new TaskCompletionSource<HttpResult>();
            var req = new UnityWebRequest(url, method);
            req.downloadHandler = new DownloadHandlerBuffer();
            req.timeout = TimeoutSeconds;
            if (body != null) req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
            foreach (var h in headers) req.SetRequestHeader(h.Key, h.Value);
            var op = req.SendWebRequest();
            op.completed += _ =>
            {
                try
                {
                    // ProtocolError still carries a status and body; only connection/processing failures throw.
                    if (req.result == UnityWebRequest.Result.ConnectionError || req.result == UnityWebRequest.Result.DataProcessingError)
                        tcs.SetException(new Exception(req.error));
                    else
                        tcs.SetResult(new HttpResult((int)req.responseCode, req.downloadHandler.text));
                }
                finally { req.Dispose(); }
            };
            return tcs.Task;
        }
    }

    public sealed class PlayerPrefsSessionStore : ISessionStore
    {
        public string Get(string key) { return PlayerPrefs.HasKey(key) ? PlayerPrefs.GetString(key) : null; }
        public void Set(string key, string value) { PlayerPrefs.SetString(key, value); PlayerPrefs.Save(); }
        public void Remove(string key) { PlayerPrefs.DeleteKey(key); PlayerPrefs.Save(); }
    }
}
#endif
