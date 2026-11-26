using System;
using System.Security.Cryptography;
using System.Text;

namespace Fujimi.Danboru
{
    public static class GJPkce
    {
        public static string NewVerifier()
        {
            var b = new byte[32];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(b);
            return Base64Url(b);                    // 43 characters, RFC 7636 4.1
        }

        /// <summary>S256 challenge: base64url(SHA256(ascii(verifier))).</summary>
        public static string Challenge(string verifier)
        {
            using (var sha = SHA256.Create()) return Base64Url(sha.ComputeHash(Encoding.ASCII.GetBytes(verifier)));
        }

        static string Base64Url(byte[] b)
        {
            return Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        }
    }
}
