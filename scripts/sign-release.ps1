param([switch]$Initialize)
$ErrorActionPreference = 'Stop'
$name = 'SouzContent.ReleaseManifest.v1'
$provider = [System.Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
if ($Initialize -and -not [System.Security.Cryptography.CngKey]::Exists($name, $provider)) {
    $options = [System.Security.Cryptography.CngKeyCreationParameters]::new()
    $options.Provider = $provider
    $options.KeyUsage = [System.Security.Cryptography.CngKeyUsages]::Signing
    $options.ExportPolicy = [System.Security.Cryptography.CngExportPolicies]::None
    $options.Parameters.Add([System.Security.Cryptography.CngProperty]::new(
        'Length', [BitConverter]::GetBytes([int]3072), [System.Security.Cryptography.CngPropertyOptions]::None
    ))
    $key = [System.Security.Cryptography.CngKey]::Create([System.Security.Cryptography.CngAlgorithm]::Rsa, $name, $options)
} else {
    $key = [System.Security.Cryptography.CngKey]::Open($name, $provider)
}
try {
    $rsa = [System.Security.Cryptography.RSACng]::new($key)
    try {
        if ($Initialize) {
            $rsa.ExportSubjectPublicKeyInfoPem()
        } else {
            $inputText = [Console]::In.ReadToEnd()
            if ($inputText -cnotmatch '\ASOUZ-RELEASE-V1\.[A-Za-z0-9_-]{1,8192}\z') { throw 'Dados de assinatura inválidos.' }
            $signature = $rsa.SignData([Text.Encoding]::ASCII.GetBytes($inputText),
                [System.Security.Cryptography.HashAlgorithmName]::SHA256,
                [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
            [Convert]::ToBase64String($signature).TrimEnd('=').Replace('+','-').Replace('/','_')
        }
    } finally { $rsa.Dispose() }
} finally { $key.Dispose() }
