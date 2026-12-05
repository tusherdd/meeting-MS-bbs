import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing: mobile/android/key.properties (never committed, see mobile/README.md).
// Without it a release build is signed with the debug key and a warning is printed.
val keyPropertiesFile = rootProject.file("key.properties")
val keyProperties = Properties()
val hasReleaseKey = keyPropertiesFile.exists()
if (hasReleaseKey) {
    keyPropertiesFile.inputStream().use { keyProperties.load(it) }
}

fun keyProperty(name: String): String =
    keyProperties.getProperty(name)?.trim()?.takeIf { it.isNotEmpty() }
        ?: throw GradleException("android/key.properties: '$name' is missing")

/** "~/bbs-keys/x.jks" → absolute path in the user's home folder. */
fun keystorePath(raw: String): String =
    if (raw.startsWith("~/")) System.getProperty("user.home") + raw.substring(1) else raw

val buildsRelease = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
if (!hasReleaseKey && buildsRelease) {
    logger.warn(
        """
        |WARNING: mobile/android/key.properties not found.
        |WARNING: This RELEASE build is signed with the DEBUG key - for testing only.
        |WARNING: Do not give this APK to users: a later update signed with the real key cannot install over it.
        """.trimMargin(),
    )
}

android {
    namespace = "bd.gov.bbs.bbs_meeting"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "bd.gov.bbs.bbs_meeting"
        minSdk = 24
        // Latest Android version supported by this Flutter release.
        targetSdk = flutter.targetSdkVersion
        // From pubspec.yaml "version: <versionName>+<versionCode>".
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = file(keystorePath(keyProperty("storeFile")))
                storePassword = keyProperty("storePassword")
                keyAlias = keyProperty("keyAlias")
                keyPassword = keyProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig =
                if (hasReleaseKey) signingConfigs.getByName("release")
                else signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
