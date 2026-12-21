import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.HexFormat;
import java.util.Locale;
import java.util.jar.JarFile;

// Verify the final upload, including any files added after signing.
class VerifyUpload {
    public static void main(String[] args) throws Exception {
        String pin = Files.readString(Path.of(args[1])).trim();
        int checked = 0;
        try (JarFile jar = new JarFile(args[0], true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName().toUpperCase(Locale.ROOT);
                if (entry.isDirectory() || name.matches("META-INF/(MANIFEST[.]MF|[^/]+[.](SF|RSA|DSA|EC))")) continue;
                try (var data = jar.getInputStream(entry)) {
                    data.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) throw new SecurityException("Missing or ambiguous signer");
                var cert = (X509Certificate)signers[0].getSignerCertPath().getCertificates().get(0);
                cert.checkValidity();
                String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
                if (!pin.equalsIgnoreCase(fingerprint)) throw new SecurityException("Upload signer mismatch");
                checked++;
            }
        }
        if (checked == 0) throw new SecurityException("No signed content");
        System.out.println("Verified upload key for " + checked + " signed entries");
    }
}
